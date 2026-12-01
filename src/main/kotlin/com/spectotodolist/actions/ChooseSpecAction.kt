package com.spectotodolist.actions

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.project.DumbAwareAction
import com.spectotodolist.ui.SpecToDoPanel

/** Tools → "Open Spec as ToDo List…": pick any Markdown file as the active spec (FR-1). */
class ChooseSpecAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        SpecToDoPanel.chooseAndOpenSpec(e.project ?: return)
    }
}
