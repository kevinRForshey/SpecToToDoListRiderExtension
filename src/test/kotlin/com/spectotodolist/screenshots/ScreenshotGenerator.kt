package com.spectotodolist.screenshots

import com.intellij.ide.ui.LafManager
import com.intellij.openapi.actionSystem.ActionToolbar
import com.intellij.openapi.actionSystem.impl.ActionButton
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.ex.EditorEx
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.util.Disposer
import com.intellij.testFramework.PlatformTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.ui.JBColor
import com.intellij.ui.treeStructure.Tree
import com.intellij.util.ui.UIUtil
import com.spectotodolist.service.ItemFilter
import com.spectotodolist.service.SpecToDoService
import com.spectotodolist.service.SpecToDoSettings
import com.spectotodolist.service.ViewMode
import com.spectotodolist.ui.SpecToDoPanel
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Container
import java.awt.Dimension
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.File
import javax.imageio.ImageIO
import javax.swing.BorderFactory
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * Renders the Marketplace / README screenshots from the real UI (`./gradlew screenshots`).
 * Output goes to the directory in the `spectodo.screenshotDir` system property; the test is a no-op without it.
 */
class ScreenshotGenerator : BasePlatformTestCase() {

    private val outDir: File? get() = System.getProperty("spectodo.screenshotDir")?.let(::File)
    private val service get() = SpecToDoService.getInstance(project)
    private val settings get() = SpecToDoSettings.getInstance(project).state

    override fun tearDown() {
        try {
            service.close()
            settings.viewMode = ViewMode.HIERARCHY
            settings.filter = ItemFilter.ALL
            settings.autoSave = false
        } finally {
            super.tearDown()
        }
    }

    fun testGenerateScreenshots() {
        val dir = outDir ?: return
        dir.mkdirs()
        myFixture.configureByText("launch-plan.md", File(System.getProperty("spectodo.demoSpec")).readText())
        service.open(myFixture.file.virtualFile)
        for ((themeId, suffix) in listOf("Islands Light" to "", "Islands Dark" to "-dark")) {
            applyTheme(themeId)
            shootAll(dir, suffix)
        }
    }

    private fun applyTheme(id: String) {
        val laf = LafManager.getInstance()
        val theme = laf.installedThemes.first { it.id == id }
        laf.setCurrentLookAndFeel(theme, false)
        laf.updateUI()
        val schemes = EditorColorsManager.getInstance()
        schemes.setGlobalScheme(schemes.getScheme(if (theme.isDark) "Dark" else "Light") ?: schemes.globalScheme)
        PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
    }

    private fun shootAll(dir: File, suffix: String) {
        val find = { title: String -> service.model!!.allItems().first { it.title == title } }

        // 1. Spec beside its ToDo list, one item selected.
        shoot(File(dir, "01-spec-and-todo-list$suffix.png"), withEditor = true) { tree ->
            selectRow(tree, "Delete account (GDPR)")
        }

        // 2. Pending changes: items checked in the list, not yet saved (title shows *, Save enabled).
        service.edit { it.setChecked(find("Production keys"), true) }
        service.edit { it.setChecked(find("Free trial flow"), true) }
        shoot(File(dir, "02-check-off-items$suffix.png"), withEditor = true) { tree ->
            selectRow(tree, "Free trial flow")
        }
        service.reload()

        // 3. Group by kind.
        settings.viewMode = ViewMode.BY_KIND
        shoot(File(dir, "03-group-by-kind$suffix.png"), withEditor = false) { tree ->
            selectRow(tree, "Double charge on retry")
        }
        settings.viewMode = ViewMode.HIERARCHY

        // 4. Only open items.
        settings.filter = ItemFilter.OPEN
        shoot(File(dir, "04-open-items$suffix.png"), withEditor = false) { tree ->
            selectRow(tree, "App Store review")
        }
        settings.filter = ItemFilter.ALL
    }

    // ------------------------------------------------------------------ rendering

    private fun shoot(file: File, withEditor: Boolean, prepare: (Tree) -> Unit) {
        val panel = SpecToDoPanel(project)
        Disposer.register(testRootDisposable, panel)
        panel.refresh()
        val tree = UIUtil.findComponentOfType(panel, Tree::class.java)!!
        PlatformTestUtil.expandAll(tree)
        prepare(tree)

        val size = if (withEditor) Dimension(1280, 760) else Dimension(640, 760)
        val root: JComponent
        var editor: EditorEx? = null
        if (withEditor) {
            val document = FileDocumentManager.getInstance().getDocument(myFixture.file.virtualFile)!!
            editor = EditorFactory.getInstance().createEditor(document, project, myFixture.file.virtualFile, true) as EditorEx
            editor.settings.isLineNumbersShown = true
            editor.settings.isFoldingOutlineShown = false
            panel.preferredSize = Dimension(640, size.height)
            panel.border = BorderFactory.createMatteBorder(0, 1, 0, 0, JBColor.border())
            root = JPanel(BorderLayout()).apply {
                add(editor.component, BorderLayout.CENTER)
                add(panel, BorderLayout.EAST)
            }
        } else {
            root = panel
        }

        val window = if (java.awt.GraphicsEnvironment.isHeadless()) null else javax.swing.JWindow().apply {
            focusableWindowState = false
            contentPane = root
            this.size = size
            isVisible = true
        }
        try {
            root.size = size
            layoutRecursively(root)
            UIUtil.findComponentsOfType(root, JComponent::class.java)
                .filterIsInstance<ActionToolbar>()
                .forEach { tb -> tb.updateActionsAsync().let { f -> PlatformTestUtil.waitForFuture(f, 10_000) } }
            PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
            layoutRecursively(root)
            // Let the New UI toolbar finish its fade-in animation before painting.
            val until = System.currentTimeMillis() + 1500
            while (System.currentTimeMillis() < until) {
                PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
                Thread.sleep(50)
            }
            ensureRowVisible(tree)

            val scale = 2
            val image = BufferedImage(size.width * scale, size.height * scale, BufferedImage.TYPE_INT_RGB)
            val g = image.createGraphics()
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON)
            g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON)
            g.scale(scale.toDouble(), scale.toDouble())
            g.color = UIUtil.getPanelBackground()
            g.fillRect(0, 0, size.width, size.height)
            root.paint(g)
            // Toolbar buttons do not paint outside a real IDE frame; draw their icons (and toggled state) in place.
            UIUtil.findComponentsOfType(root, ActionButton::class.java).forEach { button ->
                val at = javax.swing.SwingUtilities.convertPoint(button.parent, button.location, root)
                val bg = g.create(at.x, at.y, button.width, button.height) as java.awt.Graphics2D
                if (button.isSelected) {
                    bg.color = com.intellij.util.ui.JBUI.CurrentTheme.ActionButton.pressedBackground()
                    val arc = com.intellij.util.ui.JBUI.scale(8)
                    bg.fillRoundRect(2, 2, button.width - 4, button.height - 4, arc, arc)
                }
                val icon = realIcon(button.icon)
                icon.paintIcon(button, bg, (button.width - icon.iconWidth) / 2, (button.height - icon.iconHeight) / 2)
                bg.dispose()
            }
            g.dispose()
            ImageIO.write(image, "png", file)
            println("Screenshot: ${file.absolutePath}")
        } finally {
            window?.dispose()
            editor?.let { EditorFactory.getInstance().releaseEditor(it) }
        }
    }

    /**
     * The light test application replaces platform icons (AllIcons) with path-only placeholders that paint
     * nothing. Load the real SVG for such a placeholder; "FilteredIcon for x" is the disabled form of x.
     */
    private fun realIcon(icon: javax.swing.Icon): javax.swing.Icon {
        val desc = icon.toString()
        val disabled = desc.startsWith("FilteredIcon for ")
        val path = desc.removePrefix("FilteredIcon for ")
        if (!path.endsWith(".svg")) return icon
        val real = com.intellij.openapi.util.IconLoader.findIcon(path, com.intellij.icons.AllIcons::class.java.classLoader) ?: return icon
        return if (disabled) com.intellij.openapi.util.IconLoader.getDisabledIcon(real) else real
    }

    private fun selectRow(tree: Tree, titleContains: String) {
        for (row in 0 until tree.rowCount) {
            if (tree.getPathForRow(row).lastPathComponent.toString().contains(titleContains)) {
                tree.setSelectionRow(row)
                return
            }
        }
        error("No row containing '$titleContains'")
    }

    /** Scrolls the selection into view, snapped to whole rows so no row is cut off at the top. */
    private fun ensureRowVisible(tree: Tree) {
        val row = tree.selectionRows?.firstOrNull() ?: return
        tree.scrollRowToVisible(row)
        val viewport = javax.swing.SwingUtilities.getAncestorOfClass(javax.swing.JViewport::class.java, tree) as? javax.swing.JViewport ?: return
        val y = viewport.viewPosition.y
        if (y <= 0) return
        val first = tree.getClosestRowForLocation(0, y)
        val top = tree.getRowBounds(first)
        val max = tree.height - viewport.extentSize.height
        val selected = tree.getRowBounds(row)
        val down = top.y + top.height
        // Prefer starting at the next whole row; if that is out of range or hides the selection, start at this row.
        val snapped = if (top.y < y && down <= max && selected.y + selected.height <= down + viewport.extentSize.height) down else top.y
        viewport.viewPosition = java.awt.Point(viewport.viewPosition.x, snapped)
        layoutRecursively(viewport)
    }

    /** Full re-layout (the toolbar changes size once its actions update). */
    private fun layoutRecursively(c: Component) {
        fun invalidateAll(x: Component) { x.invalidate(); if (x is Container) x.components.forEach(::invalidateAll) }
        invalidateAll(c)
        (javax.swing.SwingUtilities.getWindowAncestor(c) ?: c).validate()
    }
}
