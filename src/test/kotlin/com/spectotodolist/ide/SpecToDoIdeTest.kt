package com.spectotodolist.ide

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.command.undo.UndoManager
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.fileEditor.impl.text.TextEditorProvider
import com.intellij.openapi.util.Disposer
import com.intellij.testFramework.PlatformTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.ui.treeStructure.Tree
import com.intellij.util.ui.UIUtil
import com.spectotodolist.service.SpecToDoService
import com.spectotodolist.ui.SpecToDoPanel

/** Headless IDE tests (NFR-7): the tool window panel and the service against a real Document. */
class SpecToDoIdeTest : BasePlatformTestCase() {

    private val example = """
        |# Product Spec
        |
        |## Epic: Checkout
        |
        |### Feature: Payment
        |- [x] Task: Integrate gateway
        |  - [x] Sandbox account
        |  - [ ] Production keys
        |- [ ] Bug: Double charge on retry
        |""".trimMargin()

    private val service get() = SpecToDoService.getInstance(project)

    override fun tearDown() {
        try {
            service.close()
        } finally {
            super.tearDown()
        }
    }

    private fun openExample() {
        myFixture.configureByText("spec.md", example)
        service.open(myFixture.file.virtualFile)
        assertNotNull("spec should parse", service.model)
    }

    private fun find(title: String) = service.model!!.allItems().first { it.title == title }

    /** Regression for the empty-sidebar crash: building the panel must not throw, and it must show the spec. */
    fun testPanelBuildsAndShowsItems() {
        openExample()
        val panel = SpecToDoPanel(project)
        Disposer.register(testRootDisposable, panel)
        panel.refresh()
        val tree = UIUtil.findComponentOfType(panel, Tree::class.java)
        assertNotNull("panel should contain the tree", tree)
        PlatformTestUtil.expandAll(tree!!)
        assertTrue("tree should show the spec items, rows=${tree.rowCount}", tree.rowCount >= 6)
        assertNotNull("panel should have a toolbar", panel.toolbar)
    }

    fun testSaveWritesCheckboxIntoDocument() {
        openExample()
        service.edit { it.setChecked(find("Production keys"), true) }
        assertTrue(service.isDirty)
        assertTrue(service.save())
        assertFalse(service.isDirty)
        assertEquals(example.replace("- [ ] Production keys", "- [x] Production keys"), myFixture.editor.document.text)
    }

    /** AC-5: one Undo in the editor reverts the whole save. */
    fun testSaveIsUndoneInOneStep() {
        openExample()
        service.edit { it.setChecked(find("Integrate gateway"), false) }
        service.edit { it.rename(find("Double charge on retry"), "Charged twice") }
        assertTrue(service.save())
        assertNotSame(example, myFixture.editor.document.text)

        val textEditor = TextEditorProvider.getInstance().getTextEditor(myFixture.editor)
        val undo = UndoManager.getInstance(project)
        assertTrue("save should be undoable", undo.isUndoAvailable(textEditor))
        undo.undo(textEditor)
        assertEquals(example, myFixture.editor.document.text)
    }

    /** AC-6: typing in the spec editor updates the model without pending changes. */
    fun testTypingInEditorReloadsModel() {
        openExample()
        val document = FileDocumentManager.getInstance().getDocument(myFixture.file.virtualFile)!!
        WriteCommandAction.runWriteCommandAction(project) {
            document.insertString(document.textLength, "\n- [ ] Task: Write receipts\n")
        }
        PlatformTestUtil.waitWithEventsDispatching("model should pick up the typed item", {
            service.model?.allItems()?.any { it.title == "Write receipts" } == true
        }, 5)
        assertFalse(service.isDirty)
    }
}
