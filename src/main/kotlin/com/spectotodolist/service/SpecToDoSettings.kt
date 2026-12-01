package com.spectotodolist.service

import com.intellij.openapi.components.BaseState
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.SimplePersistentStateComponent
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage
import com.intellij.openapi.components.StoragePathMacros
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project

enum class ItemFilter(val label: String) { ALL("All"), OPEN("Open"), DONE("Done") }
enum class ViewMode(val label: String) { HIERARCHY("Hierarchy"), BY_KIND("Group by Kind") }

/** Per-project, per-user settings (FR-3, FR-10, FR-13, FR-26). Stored in the workspace file, not shared via VCS. */
@Service(Service.Level.PROJECT)
@State(name = "SpecToDoSettings", storages = [Storage(StoragePathMacros.WORKSPACE_FILE)])
class SpecToDoSettings : SimplePersistentStateComponent<SpecToDoSettings.SettingsState>(SettingsState()) {

    class SettingsState : BaseState() {
        var specUrl by string()
        var autoSave by property(false)
        var filter by enum(ItemFilter.ALL)
        var viewMode by enum(ViewMode.HIERARCHY)
        var collapsedKeys by list<String>()
    }

    companion object {
        fun getInstance(project: Project): SpecToDoSettings = project.service()
    }
}
