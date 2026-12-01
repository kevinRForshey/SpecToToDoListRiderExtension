package com.spectotodolist.ui

import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.content.ContentFactory
import com.spectotodolist.service.SpecToDoService

class SpecToDoToolWindowFactory : ToolWindowFactory, DumbAware {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val panel = SpecToDoPanel(project)
        val content = ContentFactory.getInstance().createContent(panel, "", false)
        content.setDisposer(panel)
        panel.content = content
        toolWindow.contentManager.addContent(content)
        SpecToDoService.getInstance(project).restore() // FR-3
        panel.refresh()
    }
}
