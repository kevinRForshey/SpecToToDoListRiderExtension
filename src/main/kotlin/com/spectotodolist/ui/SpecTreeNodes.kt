package com.spectotodolist.ui

import com.intellij.ui.CheckboxTree
import com.intellij.ui.CheckedTreeNode
import com.intellij.ui.JBColor
import com.intellij.ui.SimpleTextAttributes
import com.intellij.util.ui.ColorIcon
import com.intellij.util.ui.ThreeStateCheckBox
import com.spectotodolist.model.ItemKind
import com.spectotodolist.model.SpecItem
import java.awt.Color
import javax.swing.Icon
import javax.swing.JTree
import javax.swing.tree.DefaultMutableTreeNode

/** Tree node for a spec item. [showPath] is used in Group-by-Kind mode (FR-7). */
class ItemNode(val item: SpecItem, val showPath: Boolean) : CheckedTreeNode(item) {
    init {
        isChecked = item.status == SpecItem.Status.DONE
        isEnabled = true // FR-16a: every item is checkable
    }

    val key: String get() = "I:" + (item.path().drop(1) + item).joinToString("/") { "${it.kind}:${it.title}" }
}

/** Header node for a kind in Group-by-Kind mode. */
class KindGroupNode(val kind: ItemKind, val count: Int) : DefaultMutableTreeNode(kind) {
    val key: String get() = "G:$kind"
}

object KindStyle {
    private val colors = mapOf(
        ItemKind.EPIC to JBColor(Color(0x8E44AD), Color(0xB07CD8)),
        ItemKind.FEATURE to JBColor(Color(0x2471A3), Color(0x5DADE2)),
        ItemKind.STORY to JBColor(Color(0x138D75), Color(0x48C9B0)),
        ItemKind.TASK to JBColor(Color(0x239B56), Color(0x58D68D)),
        ItemKind.SUBTASK to JBColor(Color(0x6E8B74), Color(0x9DB8A3)),
        ItemKind.BUG to JBColor(Color(0xC0392B), Color(0xEC7063)),
        ItemKind.CHORE to JBColor(Color(0x707B7C), Color(0xAAB7B8)),
        ItemKind.MILESTONE to JBColor(Color(0xB9770E), Color(0xF5B041)),
        ItemKind.SECTION to JBColor(Color(0x95A5A6), Color(0x7F8C8D)),
    )
    private val icons = colors.mapValues { ColorIcon(9, it.value) }

    fun color(kind: ItemKind): Color = colors.getValue(kind)
    fun icon(kind: ItemKind): Icon = icons.getValue(kind)
    fun badge(kind: ItemKind) = SimpleTextAttributes(SimpleTextAttributes.STYLE_SMALLER or SimpleTextAttributes.STYLE_BOLD, color(kind))
}

/** Renders kind badge, title (struck through when done) and progress counters (FR-8, FR-9). */
class SpecTreeRenderer : CheckboxTree.CheckboxTreeCellRenderer(true) {

    private fun stateOf(item: SpecItem): ThreeStateCheckBox.State = when (item.status) {
        SpecItem.Status.DONE -> ThreeStateCheckBox.State.SELECTED
        SpecItem.Status.PARTIAL -> ThreeStateCheckBox.State.DONT_CARE
        else -> ThreeStateCheckBox.State.NOT_SELECTED
    }

    override fun customizeRenderer(
        tree: JTree, value: Any, selected: Boolean, expanded: Boolean, leaf: Boolean, row: Int, hasFocus: Boolean,
    ) {
        val r = textRenderer
        when (value) {
            is KindGroupNode -> {
                threeStateCheckBox.isVisible = false
                r.icon = KindStyle.icon(value.kind)
                r.append(value.kind.pluralName, SimpleTextAttributes.REGULAR_BOLD_ATTRIBUTES)
                r.append("  ${value.count}", SimpleTextAttributes.GRAYED_SMALL_ATTRIBUTES)
            }
            is ItemNode -> {
                val item = value.item
                threeStateCheckBox.isVisible = true
                threeStateCheckBox.isEnabled = true
                threeStateCheckBox.state = stateOf(item) // tri-state from the model, not from tree children (FR-9)
                r.icon = KindStyle.icon(item.kind)
                if (item.kind != ItemKind.SECTION) r.append(item.kind.displayName.uppercase() + "  ", KindStyle.badge(item.kind))
                val done = item.status == SpecItem.Status.DONE
                val base = if (item.isHeading) SimpleTextAttributes.STYLE_BOLD else SimpleTextAttributes.STYLE_PLAIN
                val attrs = if (done) SimpleTextAttributes(base or SimpleTextAttributes.STYLE_STRIKEOUT, JBColor.GRAY)
                else SimpleTextAttributes(base, null)
                r.append(item.title.ifEmpty { "(untitled)" }, attrs)
                if (item.modified || item.sourceLine < 0) r.append(" *", SimpleTextAttributes.GRAYED_ATTRIBUTES)

                val checkable = item.descendants().filter { it.hasOwnCheckbox }.toList()
                if (checkable.isNotEmpty()) {
                    r.append("  ${checkable.count { it.checked == true }}/${checkable.size}", SimpleTextAttributes.GRAYED_SMALL_ATTRIBUTES)
                }
                if (value.showPath) {
                    val path = item.path().drop(1)
                    if (path.isNotEmpty()) r.append("  — " + path.joinToString(" › ") { it.title }, SimpleTextAttributes.GRAYED_SMALL_ATTRIBUTES)
                }
            }
            else -> threeStateCheckBox.isVisible = false
        }
    }
}
