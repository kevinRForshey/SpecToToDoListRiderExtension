import * as vscode from 'vscode';
import { ItemKind } from './engine';

/** Quick-input replacements for the Rider plugin's ItemEditDialog (FR-17..FR-19). */

export async function askTitle(prompt: string, value = ''): Promise<string | undefined> {
    const title = await vscode.window.showInputBox({
        title: prompt,
        prompt: 'Title',
        value,
        validateInput: v => (v.trim() ? undefined : 'Title must not be empty'),
    });
    return title?.trim();
}

/** Picks a kind; `allowSection` offers Section (a plain heading), which only headings can be. */
export async function askKind(title: string, initial: ItemKind, allowSection: boolean): Promise<ItemKind | undefined> {
    const kinds = ItemKind.entries.filter(k => allowSection || k !== ItemKind.SECTION);
    const items = kinds.map(k => ({
        label: k.displayName,
        description: k === ItemKind.SECTION ? 'plain heading, no prefix' : undefined,
        itemKind: k,
    }));
    const qp = vscode.window.createQuickPick<(typeof items)[number]>();
    qp.title = title;
    qp.placeholder = 'Kind';
    qp.items = items;
    qp.activeItems = items.filter(i => i.itemKind === initial);
    return new Promise(resolve => {
        let picked: ItemKind | undefined;
        qp.onDidAccept(() => { picked = qp.selectedItems[0]?.itemKind ?? qp.activeItems[0]?.itemKind; qp.hide(); });
        qp.onDidHide(() => { qp.dispose(); resolve(picked); });
        qp.show();
    });
}

/** Under a heading, the new child can be a sub-heading or a task-list line (FR-18). Undefined when cancelled. */
export async function askChildStyle(title: string, preferHeading: boolean): Promise<boolean | undefined> {
    const options = [
        { label: 'Task-list item', description: '- [ ] …', asHeading: false },
        { label: 'Sub-heading', description: '### …', asHeading: true },
    ];
    if (preferHeading) options.reverse();
    const pick = await vscode.window.showQuickPick(options, { title, placeHolder: 'Create as' });
    return pick?.asHeading;
}

/** Default kind for a new child of an item of `parentKind` (same rule as the Rider plugin). */
export function childKindFor(parentKind: ItemKind, parentIsTaskLine: boolean): ItemKind {
    switch (parentKind) {
        case ItemKind.EPIC: return parentIsTaskLine ? ItemKind.TASK : ItemKind.FEATURE;
        case ItemKind.FEATURE: case ItemKind.STORY: return ItemKind.TASK;
        case ItemKind.TASK: case ItemKind.SUBTASK: case ItemKind.BUG: case ItemKind.CHORE: return ItemKind.SUBTASK;
        default: return ItemKind.TASK;
    }
}
