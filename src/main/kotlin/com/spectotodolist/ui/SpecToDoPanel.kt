package com.spectotodolist.ui

import com.intellij.icons.AllIcons
import com.intellij.ide.CommonActionsManager
import com.intellij.ide.DefaultTreeExpander
import com.intellij.openapi.Disposable
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonShortcuts
import com.intellij.openapi.actionSystem.CustomShortcutSet
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.actionSystem.KeyboardShortcut
import com.intellij.openapi.actionSystem.Separator
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptor
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.DumbAwareToggleAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.ui.SimpleToolWindowPanel
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.ui.CheckboxTree
import com.intellij.ui.CheckboxTreeBase
import com.intellij.ui.CheckedTreeNode
import com.intellij.ui.DoubleClickListener
import com.intellij.ui.EditorNotificationPanel
import com.intellij.ui.PopupHandler
import com.intellij.ui.ScrollPaneFactory
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.TreeSpeedSearch
import com.intellij.ui.components.JBLabel
import com.intellij.ui.content.Content
import com.intellij.util.ui.JBUI
import com.spectotodolist.model.ItemKind
import com.spectotodolist.model.SpecDocument
import com.spectotodolist.model.SpecItem
import com.spectotodolist.service.ItemFilter
import com.spectotodolist.service.SpecToDoService
import com.spectotodolist.service.ViewMode
import java.awt.BorderLayout
import java.awt.event.KeyEvent
import java.awt.event.MouseEvent
import javax.swing.BoxLayout
import javax.swing.JPanel
import javax.swing.JProgressBar
import javax.swing.KeyStroke
import javax.swing.event.TreeExpansionEvent
import javax.swing.event.TreeExpansionListener
import javax.swing.tree.DefaultMutableTreeNode
import javax.swing.tree.DefaultTreeModel
import javax.swing.tree.TreePath

/** The "Spec ToDo" tool window content (spec §4). */
class SpecToDoPanel(private val project: Project) : SimpleToolWindowPanel(true, true), Disposable {

    var content: Content? = null
    private val service = SpecToDoService.getInstance(project)
    private val settings get() = service.settings.state

    private val tree = object : CheckboxTree(SpecTreeRenderer(), CheckedTreeNode(null), CheckboxTreeBase.CheckPolicy(false, false, false, false)) {
        override fun onNodeStateChanged(node: CheckedTreeNode?) {
            val item = (node as? ItemNode)?.item ?: return
            service.edit { it.setChecked(item, node.isChecked) } // FR-14..FR-16
        }
    }
    private val treeModel get() = tree.model as DefaultTreeModel
    private var rebuilding = false

    private val fileLabel = JBLabel().apply { font = JBUI.Fonts.label().asBold() }
    private val progressLabel = JBLabel().apply { foreground = SimpleTextAttributes.GRAYED_ATTRIBUTES.fgColor }
    private val progressBar = JProgressBar(0, 100).apply { isStringPainted = false }
    private val conflictBanner = EditorNotificationPanel(EditorNotificationPanel.Status.Warning).apply {
        text = "The spec was changed outside the ToDo list. Saving will overwrite those changes."
        createActionLabel("Reload (discard mine)") { service.reload() }
    }
    private val errorBanner = EditorNotificationPanel(EditorNotificationPanel.Status.Error)

    init {
        tree.isRootVisible = false
        tree.showsRootHandles = true
        tree.setFocusTraversalKeysEnabled(false) // let Tab / Shift+Tab reach Indent / Outdent (FR-21a)
        TreeSpeedSearch.installOn(tree, true) { path -> // FR-13a
            when (val node = path.lastPathComponent) {
                is ItemNode -> node.item.kind.displayName + " " + node.item.title
                is KindGroupNode -> node.kind.pluralName
                else -> ""
            }
        }
        tree.emptyText.text = "No spec selected"
        tree.emptyText.appendSecondaryText("Open spec…", SimpleTextAttributes.LINK_PLAIN_ATTRIBUTES) { chooseSpec() }
        tree.addTreeExpansionListener(object : TreeExpansionListener {
            override fun treeExpanded(event: TreeExpansionEvent) = trackExpansion(event.path, expanded = true)
            override fun treeCollapsed(event: TreeExpansionEvent) = trackExpansion(event.path, expanded = false)
        })
        object : DoubleClickListener() {
            override fun onDoubleClick(event: MouseEvent): Boolean {
                val path = tree.getPathForLocation(event.x, event.y) ?: return false
                val node = path.lastPathComponent as? ItemNode ?: return false
                navigateTo(node.item)
                return true
            }
        }.installOn(tree)

        val header = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
            border = JBUI.Borders.empty(6, 8)
            add(fileLabel, BorderLayout.WEST)
            add(progressBar, BorderLayout.CENTER)
            add(progressLabel, BorderLayout.EAST)
        }
        val north = JPanel().apply {
            layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(conflictBanner); add(errorBanner); add(header)
        }
        val body = JPanel(BorderLayout()).apply {
            add(north, BorderLayout.NORTH)
            add(ScrollPaneFactory.createScrollPane(tree, true), BorderLayout.CENTER)
        }
        setContent(body)
    }

    // ------------------------------------------------------------------ refresh

    fun refresh() {
        val model = service.model
        val file = service.file
        content?.displayName = file?.let { it.name + if (service.isDirty) " *" else "" } ?: ""
        fileLabel.text = file?.name ?: ""
        conflictBanner.isVisible = service.externallyChanged
        errorBanner.isVisible = service.lastError != null
        errorBanner.text = service.lastError ?: ""

        val (done, total) = model?.progress() ?: (0 to 0)
        val pct = if (total == 0) 0 else done * 100 / total
        progressBar.isVisible = model != null
        progressBar.value = pct
        progressLabel.text = if (model == null) "" else "$done of $total done ($pct%)" // FR-11

        tree.emptyText.text = when {
            file == null -> "No spec selected"
            model == null -> "Spec could not be read"
            else -> "No items match the filter"
        }
        rebuildTree(model)
    }

    private fun rebuildTree(model: SpecDocument?) {
        val selectedItem = (tree.selectionPath?.lastPathComponent as? ItemNode)?.item
        val selectedKey = (tree.selectionPath?.lastPathComponent as? ItemNode)?.key
        val root = CheckedTreeNode(null)
        if (model != null) when (settings.viewMode) {
            ViewMode.HIERARCHY -> addHierarchy(root, model.root)
            ViewMode.BY_KIND -> addByKind(root, model)
        }
        rebuilding = true
        try {
            treeModel.setRoot(root)
            // Restore expansion (FR-13): everything is expanded unless the user collapsed it.
            val collapsed = settings.collapsedKeys.toSet()
            root.depthFirstEnumeration().toList().reversed().forEach { n ->
                val node = n as DefaultMutableTreeNode
                if (node !== root && !node.isLeaf && keyOf(node) !in collapsed && node.path.all { p -> p === root || keyOf(p as DefaultMutableTreeNode) !in collapsed }) {
                    tree.expandPath(TreePath(node.path))
                }
            }
            val toSelect = root.depthFirstEnumeration().toList().firstOrNull { (it as? ItemNode)?.item === selectedItem }
                ?: root.depthFirstEnumeration().toList().firstOrNull { (it as? ItemNode)?.key == selectedKey && selectedKey != null }
            (toSelect as? DefaultMutableTreeNode)?.let { tree.selectionPath = TreePath(it.path) }
        } finally {
            rebuilding = false
        }
    }

    private fun matchesFilter(item: SpecItem): Boolean = when (settings.filter) {
        ItemFilter.ALL -> true
        ItemFilter.OPEN -> item.hasOwnCheckbox && item.status != SpecItem.Status.DONE
        ItemFilter.DONE -> item.hasOwnCheckbox && item.status == SpecItem.Status.DONE
    }

    private fun isVisible(item: SpecItem) = matchesFilter(item) || item.descendants().any { matchesFilter(it) } // FR-10

    private fun addHierarchy(parent: DefaultMutableTreeNode, item: SpecItem) {
        for (child in item.childItems) {
            if (!isVisible(child)) continue
            val node = ItemNode(child, showPath = false)
            parent.add(node)
            addHierarchy(node, child)
        }
    }

    private fun addByKind(root: DefaultMutableTreeNode, model: SpecDocument) { // FR-7
        val byKind = model.allItems()
            .filter { if (settings.filter == ItemFilter.ALL) it.kind != ItemKind.SECTION || it.hasOwnCheckbox else matchesFilter(it) }
            .groupBy { it.kind }
        for (kind in ItemKind.entries) {
            val items = byKind[kind] ?: continue
            val group = KindGroupNode(kind, items.size)
            items.forEach { group.add(ItemNode(it, showPath = true)) }
            root.add(group)
        }
    }

    private fun keyOf(node: DefaultMutableTreeNode): String? = when (node) {
        is ItemNode -> (if (node.showPath) "K" else "") + node.key
        is KindGroupNode -> node.key
        else -> null
    }

    private fun trackExpansion(path: TreePath, expanded: Boolean) {
        if (rebuilding) return
        val key = keyOf(path.lastPathComponent as DefaultMutableTreeNode) ?: return
        val keys = settings.collapsedKeys
        if (expanded) keys.remove(key) else if (key !in keys) keys.add(key)
        if (keys.size > 2000) keys.subList(0, keys.size - 2000).clear()
    }

    // ------------------------------------------------------------------ operations

    private val selectedItem: SpecItem? get() = (tree.selectionPath?.lastPathComponent as? ItemNode)?.item

    private fun chooseSpec() = chooseAndOpenSpec(project)

    private fun navigateTo(item: SpecItem) { // FR-12
        val file = service.file ?: return
        val line = if (item.sourceLine >= 0) item.sourceLine else return
        OpenFileDescriptor(project, file, line, 0).navigate(true)
    }

    private fun addItem() { // FR-17
        val anchor = selectedItem
        val siblingHeading = anchor?.isHeading ?: (service.model?.root?.childItems?.any { it.isHeading } == true)
        val dlg = ItemEditDialog(
            project, "Add Item",
            initialKind = anchor?.kind ?: if (siblingHeading) ItemKind.SECTION else ItemKind.TASK,
            allowSection = siblingHeading,
        )
        if (!dlg.showAndGet()) return
        service.edit { selectAfterRefresh(it.addSibling(anchor, dlg.itemTitle, dlg.kind)) }
    }

    private fun addChild() { // FR-18
        val parent = selectedItem ?: return
        val childKind = when (parent.kind) {
            ItemKind.EPIC -> ItemKind.FEATURE
            ItemKind.FEATURE -> ItemKind.TASK
            ItemKind.STORY -> ItemKind.TASK
            ItemKind.TASK, ItemKind.SUBTASK, ItemKind.BUG, ItemKind.CHORE -> ItemKind.SUBTASK
            else -> ItemKind.TASK
        }
        val dlg = ItemEditDialog(
            project, "Add Child to \"${parent.title}\"",
            initialKind = if (parent.isCheckbox && childKind == ItemKind.FEATURE) ItemKind.TASK else childKind,
            initialAsHeading = if (parent.isHeading) (parent.kind == ItemKind.EPIC) else null,
            allowSection = false,
        )
        if (!dlg.showAndGet()) return
        service.edit { selectAfterRefresh(it.addChild(parent, dlg.itemTitle, dlg.kind, dlg.asHeading)) }
    }

    private fun editItem() { // FR-19
        val item = selectedItem ?: return
        val dlg = ItemEditDialog(project, "Edit Item", item.title, item.kind, allowSection = item.isHeading)
        if (!dlg.showAndGet()) return
        service.edit {
            it.rename(item, dlg.itemTitle)
            it.setKind(item, dlg.kind)
        }
    }

    private fun deleteItem() { // FR-20
        val item = selectedItem ?: return
        val n = item.descendants().count()
        val msg = "Delete \"${html(item.title)}\"" + (if (n > 0) " and its $n child item${if (n == 1) "" else "s"}" else "") + "?"
        if (Messages.showYesNoDialog(project, msg, "Delete Item", Messages.getQuestionIcon()) != Messages.YES) return
        service.edit { it.delete(item) }
    }

    private fun moveItem(up: Boolean) { // FR-21
        val item = selectedItem ?: return
        service.edit { it.move(item, up) }
    }

    private fun save() { // FR-23
        if (!service.save()) service.lastError?.let { Messages.showErrorDialog(project, html(it), "Save Spec") }
    }

    private fun revert() { // FR-27
        if (service.isDirty &&
            Messages.showYesNoDialog(project, "Discard all pending changes?", "Revert", Messages.getQuestionIcon()) != Messages.YES
        ) return
        service.reload()
    }

    private fun selectAfterRefresh(item: SpecItem) {
        ApplicationManager.getApplication().invokeLater({
            val node = (treeModel.root as DefaultMutableTreeNode).depthFirstEnumeration().toList().firstOrNull { (it as? ItemNode)?.item === item }
            (node as? DefaultMutableTreeNode)?.let { tree.selectionPath = TreePath(it.path); tree.scrollPathToVisible(tree.selectionPath) }
        }, project.disposed)
    }

    // ------------------------------------------------------------------ actions

    private inner class Act(
        text: String, icon: javax.swing.Icon?, private val enabled: () -> Boolean = { true }, private val run: () -> Unit,
    ) : DumbAwareAction(text, null, icon) {
        override fun getActionUpdateThread() = ActionUpdateThread.EDT
        override fun update(e: AnActionEvent) { e.presentation.isEnabled = enabled() }
        override fun actionPerformed(e: AnActionEvent) = run()
    }

    private val hasModel = { service.model != null }
    private val hasSelection = { selectedItem != null }

    private fun setSelectedDone(done: Boolean) { // FR-16b
        val item = selectedItem ?: return
        service.edit { it.setChecked(item, done) }
    }

    private val markDoneAction = Act("Mark Done", AllIcons.Actions.Checked, { selectedItem?.let { it.status != SpecItem.Status.DONE } == true }) {
        setSelectedDone(true)
    }
    private val markNotDoneAction = Act("Mark Not Done", AllIcons.Actions.Undo, { selectedItem?.let { it.status == SpecItem.Status.DONE || it.status == SpecItem.Status.PARTIAL } == true }) {
        setSelectedDone(false)
    }

    private val openAction = Act("Open Spec…", AllIcons.Actions.MenuOpen) { chooseSpec() }
    private val saveAction = Act("Save to Spec", AllIcons.Actions.MenuSaveall, { service.isDirty }) { save() }.also {
        it.registerCustomShortcutSet(ActionManager.getInstance().getAction("SaveAll").shortcutSet, tree)
    }
    private val revertAction = Act("Revert Pending Changes", AllIcons.Actions.Rollback, { service.isDirty }) { revert() }
    private val reloadAction = Act("Reload Spec", AllIcons.Actions.Refresh, { service.file != null }) { revert() }
    private val addAction = Act("Add Item", AllIcons.General.Add, hasModel) { addItem() }.also {
        it.registerCustomShortcutSet(CommonShortcuts.getNewForDialogs(), tree)
    }
    private val addChildAction = Act("Add Child Item", AllIcons.Actions.AddList, hasSelection) { addChild() }.also {
        it.registerCustomShortcutSet(CustomShortcutSet(KeyStroke.getKeyStroke(KeyEvent.VK_INSERT, KeyEvent.SHIFT_DOWN_MASK)), tree)
    }
    private val editAction = Act("Edit Item…", AllIcons.Actions.Edit, hasSelection) { editItem() }.also {
        it.registerCustomShortcutSet(CustomShortcutSet(KeyStroke.getKeyStroke(KeyEvent.VK_F2, 0)), tree)
    }
    private val deleteAction = Act("Delete Item", AllIcons.General.Remove, hasSelection) { deleteItem() }.also {
        it.registerCustomShortcutSet(CommonShortcuts.getDelete(), tree)
    }
    private val moveUpAction = Act("Move Up", AllIcons.Actions.MoveUp, { selectedItem?.let { canMove(it, true) } == true }) { moveItem(true) }.also {
        it.registerCustomShortcutSet(CommonShortcuts.MOVE_UP, tree)
    }
    private val moveDownAction = Act("Move Down", AllIcons.Actions.MoveDown, { selectedItem?.let { canMove(it, false) } == true }) { moveItem(false) }.also {
        it.registerCustomShortcutSet(CommonShortcuts.MOVE_DOWN, tree)
    }
    private val navigateAction = Act("Jump to Source", AllIcons.Actions.EditSource, hasSelection) { selectedItem?.let { navigateTo(it) } }.also {
        it.registerCustomShortcutSet(CustomShortcutSet(KeyboardShortcut(KeyStroke.getKeyStroke(KeyEvent.VK_F4, 0), null), KeyboardShortcut(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), null)), tree)
    }

    private val indentAction = Act("Indent", AllIcons.Actions.Forward, { selectedItem?.let { service.editor?.canIndent(it) } == true }) { // FR-21a
        selectedItem?.let { item -> service.edit { it.indent(item) } }
    }.also { it.registerCustomShortcutSet(CustomShortcutSet(KeyboardShortcut(KeyStroke.getKeyStroke(KeyEvent.VK_TAB, 0), null)), tree) }

    private val outdentAction = Act("Outdent", AllIcons.Actions.Back, { selectedItem?.let { service.editor?.canOutdent(it) } == true }) { // FR-21a
        selectedItem?.let { item -> service.edit { it.outdent(item) } }
    }.also { it.registerCustomShortcutSet(CustomShortcutSet(KeyboardShortcut(KeyStroke.getKeyStroke(KeyEvent.VK_TAB, KeyEvent.SHIFT_DOWN_MASK), null)), tree) }

    private fun canMove(item: SpecItem, up: Boolean): Boolean = service.editor?.canMove(item, up) == true

    private inner class FilterAction(private val filter: ItemFilter) : DumbAwareToggleAction(filter.label) {
        override fun getActionUpdateThread() = ActionUpdateThread.EDT
        override fun isSelected(e: AnActionEvent) = settings.filter == filter
        override fun setSelected(e: AnActionEvent, state: Boolean) {
            if (state) { settings.filter = filter; refresh() }
        }
    }

    private val groupByKindAction = object : DumbAwareToggleAction("Group by Kind", "Group items by Epic, Feature, Task, …", AllIcons.Actions.GroupBy) {
        override fun getActionUpdateThread() = ActionUpdateThread.EDT
        override fun isSelected(e: AnActionEvent) = settings.viewMode == ViewMode.BY_KIND
        override fun setSelected(e: AnActionEvent, state: Boolean) {
            settings.viewMode = if (state) ViewMode.BY_KIND else ViewMode.HIERARCHY
            refresh()
        }
    }

    private val autoSaveAction = object : DumbAwareToggleAction("Auto-Save Changes to Spec") { // FR-26
        override fun getActionUpdateThread() = ActionUpdateThread.EDT
        override fun isSelected(e: AnActionEvent) = settings.autoSave
        override fun setSelected(e: AnActionEvent, state: Boolean) {
            settings.autoSave = state
            if (state && service.isDirty) save()
        }
    }

    private fun filterGroup() = DefaultActionGroup("Filter", true).apply {
        templatePresentation.icon = AllIcons.General.Filter
        ItemFilter.entries.forEach { add(FilterAction(it)) }
    }

    private fun toolbarActions() = DefaultActionGroup().apply {
        val expander = DefaultTreeExpander(tree)
        val cam = CommonActionsManager.getInstance()
        add(openAction); add(reloadAction); add(saveAction); add(revertAction)
        add(Separator.getInstance())
        add(markDoneAction); add(markNotDoneAction)
        add(Separator.getInstance())
        add(addAction); add(addChildAction); add(editAction); add(deleteAction); add(moveUpAction); add(moveDownAction)
        add(indentAction); add(outdentAction)
        add(Separator.getInstance())
        add(filterGroup()); add(groupByKindAction)
        add(cam.createExpandAllAction(expander, tree)); add(cam.createCollapseAllAction(expander, tree))
        add(Separator.getInstance())
        add(DefaultActionGroup("Options", true).apply {
            templatePresentation.icon = AllIcons.General.GearPlain
            add(autoSaveAction)
        })
    }

    private fun popupActions() = DefaultActionGroup().apply {
        add(navigateAction)
        add(Separator.getInstance())
        add(markDoneAction); add(markNotDoneAction)
        add(Separator.getInstance())
        add(addAction); add(addChildAction); add(editAction); add(deleteAction)
        add(Separator.getInstance())
        add(moveUpAction); add(moveDownAction); add(indentAction); add(outdentAction)
    }

    override fun dispose() = Unit

    // Must come after every action property: Kotlin runs initializers in declaration order, and the actions
    // would still be null if the toolbar were built in the first init block.
    init {
        val toolbar = ActionManager.getInstance().createActionToolbar("SpecToDoToolbar", toolbarActions(), true)
        toolbar.targetComponent = this
        setToolbar(toolbar.component)
        PopupHandler.installPopupMenu(tree, popupActions(), "SpecToDoPopup")

        service.addListener(this) { ApplicationManager.getApplication().invokeLater({ refresh() }, project.disposed) }
    }

    companion object {
        const val TOOL_WINDOW_ID = "Spec ToDo"

        /**
         * Escapes spec text (item titles, file names) for [Messages] dialogs, which render their message as HTML.
         * Without it a spec from an untrusted repository could inject markup, e.g. remote images, into a dialog.
         */
        private fun html(text: String): String = StringUtil.escapeXmlEntities(text)

        /** Shows a Markdown file chooser and opens the chosen file as the active spec (FR-1). */
        fun chooseAndOpenSpec(project: Project) {
            val descriptor = FileChooserDescriptor(true, false, false, false, false, false)
                .withTitle("Choose Spec Document")
                .withDescription("Select a Markdown (.md) spec to show as a ToDo list")
                .withFileFilter { SpecToDoService.isSpecFile(it) }
            FileChooser.chooseFile(descriptor, project, SpecToDoService.getInstance(project).file) { openSpec(project, it) }
        }

        /** Opens [file] as the active spec, asking what to do with pending changes on another spec (FR-1, FR-2). */
        fun openSpec(project: Project, file: VirtualFile) {
            val service = SpecToDoService.getInstance(project)
            if (service.file != file && service.isDirty) {
                when (Messages.showYesNoCancelDialog(
                    project, "Save pending changes to ${html(service.file?.name ?: "")} before opening ${html(file.name)}?",
                    "Open Spec", "Save", "Discard", "Cancel", Messages.getQuestionIcon(),
                )) {
                    Messages.YES -> if (!service.save()) return
                    Messages.NO -> Unit
                    else -> return
                }
            }
            service.open(file)
            ToolWindowManager.getInstance(project).getToolWindow(TOOL_WINDOW_ID)?.activate(null)
        }
    }
}
