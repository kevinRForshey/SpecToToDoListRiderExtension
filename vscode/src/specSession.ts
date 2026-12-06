import * as vscode from 'vscode';
import { computeEdits, parse, serialize, SpecDocument, SpecEditor, SpecItem } from './engine';

const ACTIVE_SPEC_KEY = 'specTodo.activeSpec';

/** Spec files the extension accepts (spec §1.2: Markdown only). */
export function isSpecFile(uri: vscode.Uri): boolean {
    return /\.(md|markdown)$/i.test(uri.path);
}

/**
 * The active spec (one per workspace) and its parsed model.
 *
 * The spec's TextDocument buffer is the single place pending changes live (vscode/SPEC.md, VS-1): every tree action
 * is applied straight to the buffer as minimal text edits, so VS Code's own dirty marker, Save, Revert and Undo apply.
 * The model is re-parsed from the buffer on every change, which also covers typing in the editor (FR-4, AC-6).
 */
export class SpecSession implements vscode.Disposable {
    private readonly changed = new vscode.EventEmitter<void>();
    /** Fires after the spec, its model or its dirty state changed. */
    readonly onDidChange = this.changed.event;

    private _uri: vscode.Uri | undefined;
    private _model: SpecDocument | undefined;
    /** `document.version` the model was parsed from; tree elements from an older model must not be edited. */
    private modelVersion = -1;
    private _error: string | undefined;
    private watcher: vscode.FileSystemWatcher | undefined;
    private readonly disposables: vscode.Disposable[] = [];

    constructor(private readonly state: vscode.Memento) {
        this.disposables.push(
            this.changed,
            vscode.workspace.onDidChangeTextDocument(e => {
                if (this.isActive(e.document.uri)) this.reparse(e.document);
            }),
            vscode.workspace.onDidSaveTextDocument(d => { if (this.isActive(d.uri)) this.changed.fire(); }),
        );
    }

    get uri(): vscode.Uri | undefined { return this._uri; }
    get model(): SpecDocument | undefined { return this._model; }
    /** Why the active spec could not be read, if it couldn't. */
    get error(): string | undefined { return this._error; }
    /** True when the spec has edits not yet saved to disk (FR-22). */
    get isDirty(): boolean { return this.openDocument()?.isDirty ?? false; }

    /** Whether `item` belongs to the current model (tree elements from a replaced model must not be edited). */
    owns(item: SpecItem): boolean {
        let top = item;
        while (top.parent) top = top.parent;
        return top === this._model?.root;
    }

    private isActive(uri: vscode.Uri): boolean {
        return this._uri !== undefined && uri.toString() === this._uri.toString();
    }

    private openDocument(): vscode.TextDocument | undefined {
        return this._uri && vscode.workspace.textDocuments.find(d => this.isActive(d.uri));
    }

    /** Reloads the spec remembered for this workspace (FR-3). */
    async restore(): Promise<void> {
        const saved = this.state.get<string>(ACTIVE_SPEC_KEY);
        if (saved) await this.open(vscode.Uri.parse(saved));
    }

    /** Makes `uri` the active spec (FR-1, FR-2). */
    async open(uri: vscode.Uri): Promise<void> {
        this._uri = uri;
        await this.state.update(ACTIVE_SPEC_KEY, uri.toString());
        this.watcher?.dispose();
        // An open document follows disk changes by itself; the watcher covers a spec no editor holds open (FR-4).
        this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), uri.path.split('/').pop()!));
        this.watcher.onDidChange(() => { if (!this.openDocument()) void this.load(); });
        this.watcher.onDidCreate(() => void this.load());
        this.watcher.onDidDelete(() => { if (!this.openDocument()) void this.load(); });
        await this.load();
    }

    /** Re-reads the active spec (Reload). */
    async load(): Promise<void> {
        if (!this._uri) return;
        try {
            this.reparse(await vscode.workspace.openTextDocument(this._uri));
        } catch (e) {
            this._model = undefined;
            this.modelVersion = -1;
            this._error = `Could not read ${this._uri.fsPath}: ${e instanceof Error ? e.message : String(e)}`;
            this.changed.fire();
        }
    }

    private reparse(document: vscode.TextDocument): void {
        this._model = parse(document.getText());
        this.modelVersion = document.version;
        this._error = undefined;
        this.changed.fire();
    }

    /**
     * Applies an engine operation to the spec buffer as minimal text edits (FR-24) and, with auto-save on, saves it
     * (FR-26). `op` gets the model the tree is showing; its items are the tree's elements. Returns the item the
     * operation returned (e.g. a newly added one) so the caller can select it, or undefined when nothing changed.
     */
    async mutate<T extends SpecItem | boolean | void>(op: (editor: SpecEditor, model: SpecDocument) => T): Promise<T | undefined> {
        if (!this._uri || !this._model) return undefined;
        const document = await vscode.workspace.openTextDocument(this._uri);
        if (document.version !== this.modelVersion) {
            // The tree is showing an older model than the buffer; its items no longer match the text.
            this.reparse(document);
            void vscode.window.showInformationMessage('The spec changed. The ToDo list was refreshed; please try again.');
            return undefined;
        }
        const before = document.getText();
        const model = this._model;
        const result = op(new SpecEditor(model), model);
        const after = serialize(model);
        if (after === before) return result;

        const edit = new vscode.WorkspaceEdit();
        for (const e of computeEdits(before, after)) {
            edit.replace(document.uri, new vscode.Range(document.positionAt(e.start), document.positionAt(e.end)), e.text);
        }
        if (!(await vscode.workspace.applyEdit(edit))) {
            this.reparse(document); // drop the in-memory change; the buffer is the truth
            void vscode.window.showErrorMessage(`Could not update ${vscode.workspace.asRelativePath(document.uri)}. Is it read-only?`);
            return undefined;
        }
        if (vscode.workspace.getConfiguration('specTodo', document.uri).get<boolean>('autoSave')) await this.save();
        return result;
    }

    /** Writes the buffer to disk (FR-23). Shows an error and keeps the edits if that fails (FR-28). */
    async save(): Promise<boolean> {
        const document = this.openDocument();
        if (!document) return true;
        if (!document.isDirty) return true;
        const ok = await document.save();
        if (!ok) void vscode.window.showErrorMessage(`Could not save ${vscode.workspace.asRelativePath(document.uri)}. Your changes are kept in the editor.`);
        this.changed.fire();
        return ok;
    }

    /** Discards unsaved changes and reloads the spec from disk (FR-27). The revert is itself undoable. */
    async revert(): Promise<void> {
        const document = this.openDocument();
        if (!this._uri || !document?.isDirty) return;
        const onDisk = new TextDecoder().decode(await vscode.workspace.fs.readFile(this._uri));
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), onDisk);
        if (await vscode.workspace.applyEdit(edit)) await document.save();
    }

    dispose(): void {
        this.watcher?.dispose();
        this.disposables.forEach(d => d.dispose());
    }
}
