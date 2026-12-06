import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { FromWebview, ToWebview, ViewState } from './webview/protocol';

/**
 * The Spec ToDo list: a webview view in its own container in the secondary side bar (vscode/SPEC.md, VS-13).
 *
 * The webview draws the list itself (src/webview/main.ts) so it can have real tri-state checkboxes, strike-through,
 * progress bars and inline editing, none of which a native tree view offers. It holds no spec state of its own: it
 * renders the `ViewState` it's sent and posts every action back as a message.
 */
export class SpecListView implements vscode.WebviewViewProvider, vscode.Disposable {
    static readonly viewType = 'specTodo.list';

    private view: vscode.WebviewView | undefined;
    /** The webview has loaded its script and can take messages. */
    private ready = false;
    /** Messages sent before the webview was ready (e.g. "begin add" from a command that had to open the view first). */
    private pending: ToWebview[] = [];
    private readonly received = new vscode.EventEmitter<FromWebview>();
    readonly onDidReceiveMessage = this.received.event;
    private readonly disposables: vscode.Disposable[] = [this.received];

    constructor(private readonly extensionUri: vscode.Uri, private readonly state: () => ViewState) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        this.ready = false;
        const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
        const media = vscode.Uri.joinPath(this.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: [dist, media] };
        view.webview.html = this.html(view.webview, dist, media);
        this.updateDescription();

        const subs = [
            view.webview.onDidReceiveMessage((msg: FromWebview) => {
                if (msg?.type === 'ready') {
                    this.ready = true;
                    this.post({ type: 'state', state: this.state() });
                    const queued = this.pending;
                    this.pending = [];
                    queued.forEach(m => this.post(m));
                } else if (msg && typeof msg.type === 'string') {
                    this.received.fire(msg);
                }
            }),
            view.onDidDispose(() => {
                if (this.view === view) { this.view = undefined; this.ready = false; }
                subs.forEach(s => s.dispose());
            }),
        ];
    }

    /** Sends the current state to the webview (a no-op while it's hidden; it asks again when it loads). */
    update(): void {
        this.updateDescription();
        if (this.ready) this.post({ type: 'state', state: this.state() });
    }

    /** Sends a message, queueing it until the webview is ready. */
    post(message: ToWebview): void {
        if (this.view && this.ready) void this.view.webview.postMessage(message);
        else if (message.type !== 'state') this.pending.push(message);
    }

    /** Opens the side bar on the list and focuses it. */
    async show(): Promise<void> {
        await vscode.commands.executeCommand(`${SpecListView.viewType}.focus`);
    }

    get isVisible(): boolean { return this.view?.visible === true; }

    private updateDescription(): void {
        if (!this.view) return;
        const s = this.state();
        this.view.description = s.fileName ? (s.dirty ? '● ' : '') + s.fileName : undefined;
    }

    private html(webview: vscode.Webview, dist: vscode.Uri, media: vscode.Uri): string {
        const nonce = randomBytes(16).toString('hex');
        const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'));
        const style = webview.asWebviewUri(vscode.Uri.joinPath(media, 'list.css'));
        const csp = [
            "default-src 'none'",
            `style-src ${webview.cspSource}`,
            `img-src ${webview.cspSource} data:`,
            `font-src ${webview.cspSource}`,
            `script-src 'nonce-${nonce}'`,
        ].join('; ');
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>Spec ToDo</title>
</head>
<body>
<div id="app" data-vscode-context='{"preventDefaultContextMenuItems": true}'></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }

    dispose(): void {
        this.disposables.forEach(d => d.dispose());
    }
}
