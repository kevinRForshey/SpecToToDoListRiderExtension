package com.spectotodolist.actions

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.project.DumbAwareAction
import com.spectotodolist.service.SpecToDoService
import com.spectotodolist.ui.SpecToDoPanel

/** "Open as ToDo List" in the editor, editor tab and project view popups (FR-2). */
class OpenSpecAsToDoAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null && SpecToDoService.isSpecFile(e.getData(CommonDataKeys.VIRTUAL_FILE))
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)?.takeIf { SpecToDoService.isSpecFile(it) } ?: return
        SpecToDoPanel.openSpec(project, file)
    }
}
