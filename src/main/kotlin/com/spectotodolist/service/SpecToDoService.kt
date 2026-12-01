package com.spectotodolist.service

import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.ReadonlyStatusHandler
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.util.Alarm
import com.spectotodolist.model.SpecDocument
import com.spectotodolist.parser.SpecEditor
import com.spectotodolist.parser.SpecParser
import com.spectotodolist.parser.SpecSerializer
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Holds the active spec and its parsed model; performs load / save / revert and watches the document for
 * external changes (FR-1..FR-5, FR-22..FR-28). All methods must be called on the EDT.
 */
@Service(Service.Level.PROJECT)
class SpecToDoService(private val project: Project) : Disposable {

    var file: VirtualFile? = null
        private set
    var model: SpecDocument? = null
        private set
    /** Editing operations on [model]; null when no spec is loaded. Use [edit] to change the model. */
    var editor: SpecEditor? = null
        private set

    /** The spec's document, kept so the IDE-wide document listener is a cheap identity check. */
    private var document: Document? = null

    /** The spec text changed outside the tool window while there were pending changes (FR-5). */
    var externallyChanged = false
        private set

    /**
     * Last error message to show in the UI, cleared on the next successful operation. Plain text that can contain
     * file names, so escape it for HTML components; it always starts with fixed text, never with a file name.
     */
    var lastError: String? = null
        private set

    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    private var writingDocument = false
    private val reloadAlarm = Alarm(Alarm.ThreadToUse.SWING_THREAD, this)

    val settings get() = SpecToDoSettings.getInstance(project)
    val isDirty get() = model?.isModified == true

    init {
        EditorFactory.getInstance().eventMulticaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                if (!writingDocument && event.document === document) onExternalChange()
            }
        }, this)
    }

    fun addListener(parent: Disposable, listener: () -> Unit) {
        listeners += listener
        com.intellij.openapi.util.Disposer.register(parent) { listeners -= listener }
    }

    private fun fire() = listeners.forEach { it() }

    /** Looks the document up again (it can change after the file is deleted, recreated or reloaded) and remembers it. */
    private fun document(): Document? =
        file?.takeIf { it.isValid }?.let { FileDocumentManager.getInstance().getDocument(it) }.also { document = it }

    // ------------------------------------------------------------------ loading (FR-1..FR-5)

    /** Restores the spec remembered for this project (FR-3). */
    fun restore() {
        if (file != null) return
        val url = settings.state.specUrl ?: return
        VirtualFileManager.getInstance().findFileByUrl(url)?.takeIf { it.isValid }?.let { open(it) }
    }

    fun open(newFile: VirtualFile) {
        file = newFile
        settings.state.specUrl = newFile.url
        reload()
    }

    fun close() {
        file = null
        document = null
        model = null
        editor = null
        externallyChanged = false
        settings.state.specUrl = null
        fire()
    }

    /** Re-parses the spec from its document, discarding pending changes (FR-27). */
    fun reload() {
        val doc = document()
        if (doc == null) {
            model = null
            editor = null
            lastError = file?.let { "Cannot read the spec ${it.presentableUrl}" }
        } else {
            model = SpecParser.parse(doc.text).also { editor = SpecEditor(it) }
            lastError = null
        }
        externallyChanged = false
        fire()
    }

    private fun onExternalChange() {
        if (isDirty) {
            externallyChanged = true
            fire()
        } else {
            // Coalesce bursts of typing into one reload (FR-4).
            reloadAlarm.cancelAllRequests()
            reloadAlarm.addRequest({ if (!isDirty) reload() }, 300, ModalityState.any())
        }
    }

    // ------------------------------------------------------------------ editing (FR-14..FR-21, FR-26)

    /** Applies [op] to the model; saves immediately when auto-save is on. */
    fun edit(op: (SpecEditor) -> Unit) {
        val e = editor ?: return
        op(e)
        if (settings.state.autoSave && isDirty) save() else fire()
    }

    // ------------------------------------------------------------------ saving (FR-22..FR-28)

    /** Writes pending changes into the spec document in one undoable command and saves it. Returns success. */
    fun save(): Boolean {
        val f = file ?: return false
        val m = model ?: return false
        val doc = document()
        if (doc == null) return fail("Cannot open the spec ${f.presentableUrl} for writing")
        if (ReadonlyStatusHandler.getInstance(project).ensureFilesWritable(listOf(f)).hasReadonlyFiles() || !doc.isWritable) {
            return fail("Cannot save: ${f.name} is read-only. Your changes were kept but not saved.")
        }

        val newText = SpecSerializer.serialize(m) // documents always use '\n'; the file keeps its own separators
        val oldText = doc.charsSequence.toString()
        if (newText != oldText) {
            // Replace only the differing middle region so carets, markers and folding elsewhere are undisturbed (FR-24).
            var start = 0
            val max = minOf(oldText.length, newText.length)
            while (start < max && oldText[start] == newText[start]) start++
            var endOld = oldText.length
            var endNew = newText.length
            while (endOld > start && endNew > start && oldText[endOld - 1] == newText[endNew - 1]) { endOld--; endNew-- }
            writingDocument = true
            try {
                WriteCommandAction.writeCommandAction(project).withName("Update Spec ToDo List").run<RuntimeException> {
                    doc.replaceString(start, endOld, newText.substring(start, endNew))
                }
            } finally {
                writingDocument = false
            }
        }
        ApplicationManager.getApplication().runWriteAction { FileDocumentManager.getInstance().saveDocument(doc) }
        reload()
        return true
    }

    private fun fail(message: String): Boolean {
        lastError = message
        fire()
        return false
    }

    override fun dispose() {
        listeners.clear()
    }

    companion object {
        fun getInstance(project: Project): SpecToDoService = project.service()

        fun isSpecFile(file: VirtualFile?) = file != null && !file.isDirectory && file.extension?.lowercase() in setOf("md", "markdown")
    }
}
