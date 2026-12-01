package com.spectotodolist.parser

import com.spectotodolist.model.ItemKind
import com.spectotodolist.model.ItemStyle
import com.spectotodolist.model.SpecDocument
import com.spectotodolist.model.SpecItem
import com.spectotodolist.model.SpecNode
import com.spectotodolist.model.TextLine
import com.spectotodolist.model.addChild

/**
 * Mutation operations on a [SpecDocument] (FR-14..FR-21).
 *
 * Every operation keeps the tree consistent with what [SpecParser] would produce from the serialised text, so that
 * saving and re-parsing yields the same structure the user sees (AC-4).
 */
class SpecEditor(val doc: SpecDocument) {

    private val blank get() = TextLine(if (doc.lineSeparator == "\r\n") "\r" else "")

    // ---------------------------------------------------------------- checking (FR-14..FR-16)

    /** Sets [item]'s own checkbox (if any) and every checkable descendant to [done]. Returns true if anything changed. */
    fun setChecked(item: SpecItem, done: Boolean): Boolean {
        val heading = item.style as? ItemStyle.Heading
        if (heading != null && item.checkableItems().none()) {
            // FR-16a: a plain heading with nothing checkable beneath it gets its own checkbox.
            item.style = heading.copy(hasCheckbox = true)
            item.checked = done
            item.modified = true
            return true
        }
        var changed = false
        for (it in item.checkableItems()) {
            if (it.checked != done) {
                it.checked = done
                if (done && it.checkedChar == ' ') it.checkedChar = 'x'
                it.modified = true
                changed = true
            }
        }
        return changed
    }

    // ---------------------------------------------------------------- editing (FR-19)

    fun rename(item: SpecItem, newTitle: String): Boolean {
        val t = sanitize(newTitle)
        if (t == item.title) return false
        item.title = t
        item.modified = true
        return true
    }

    fun setKind(item: SpecItem, newKind: ItemKind): Boolean {
        val kind = if (item.isCheckbox && newKind == ItemKind.SECTION) inferredKind(item) else newKind
        if (kind == item.kind) return false
        item.kind = kind
        item.prefixRaw = prefixFor(kind, inferredKind(item))
        item.explicitKind = item.prefixRaw.isNotEmpty()
        item.modified = true
        return true
    }

    // ---------------------------------------------------------------- adding (FR-17, FR-18)

    /**
     * Adds a sibling directly after [anchor] with the same structure (heading or task-list line).
     * With no anchor, adds a top-level item at the end of the document: a heading when the document has
     * top-level headings, otherwise a task-list line.
     */
    fun addSibling(anchor: SpecItem?, title: String, kind: ItemKind): SpecItem {
        if (anchor == null) {
            val asHeading = doc.root.childItems.any { it.isHeading }
            return addChild(doc.root, title, kind, asHeading)
        }
        val parent = anchor.parent ?: doc.root
        val index = parent.children.indexOf(anchor) + 1
        val item = when (val s = anchor.style) {
            is ItemStyle.Heading -> newHeading(s.level, s.leading, title, kind, s.hasCheckbox)
            is ItemStyle.Checkbox -> newCheckbox(s.indent, s.marker, title, kind, if (parent.isCheckbox) ItemKind.SUBTASK else ItemKind.TASK)
        }
        if (anchor.isCheckbox) {
            // Keep blank lines that separated the anchor's subtree from what follows at the end of the new item.
            val trailing = takeTrailingBlanks(anchor)
            parent.addChild(item, index)
            trailing.forEach { item.addChild(it) }
        } else {
            var at = index
            if (!endsWithBlank(anchor)) parent.addChild(blank, at++)
            parent.addChild(item, at)
            if ((parent.children.getOrNull(at + 1) as? SpecItem)?.isHeading == true) item.addChild(blank)
        }
        doc.structureModified = true
        return item
    }

    /** Adds a child under [parent]. [asHeading] is only honoured when [parent] is a heading (or the root). */
    fun addChild(parent: SpecItem, title: String, kind: ItemKind, asHeading: Boolean): SpecItem {
        val parentIsHeading = parent.isHeading // root is a level-0 heading
        val item: SpecItem
        val parentLevel = (parent.style as? ItemStyle.Heading)?.level ?: 6
        if (asHeading && parentIsHeading && parentLevel < 6) {
            // Appended at the end of the section, so it must not be deeper than the last sub-heading (or it would nest in it).
            val sibling = parent.childItems.lastOrNull { it.isHeading }?.style as? ItemStyle.Heading
            val level = sibling?.level ?: (parentLevel + 1)
            item = newHeading(level, "", title, kind, sibling?.hasCheckbox ?: false)
            val trailing = lastLineOf(parent)
            if (trailing != null && trailing.isNotBlank()) parent.addChild(blank)
            parent.addChild(item)
        } else {
            val existing = parent.childItems.firstOrNull { it.isCheckbox }?.style as? ItemStyle.Checkbox
            val style = existing ?: when (val ps = parent.style) {
                is ItemStyle.Checkbox -> ItemStyle.Checkbox(ps.indent + " ".repeat(ps.marker.length + 1), "-")
                is ItemStyle.Heading -> ItemStyle.Checkbox("", "-")
            }
            item = newCheckbox(style.indent, style.marker, title, kind, if (parent.isCheckbox) ItemKind.SUBTASK else ItemKind.TASK)
            // Task-list lines of a heading must precede its sub-headings; insert before trailing blank lines.
            var index = parent.children.indexOfFirst { it is SpecItem && it.isHeading }.let { if (it < 0) parent.children.size else it }
            while (index > 0 && parent.children[index - 1].let { it is TextLine && it.text.isBlank() }) index--
            when (val prev = parent.children.getOrNull(index - 1)) {
                is SpecItem -> {
                    // After another task-list subtree: take over its trailing blank lines so the list stays tight.
                    val trailing = takeTrailingBlanks(prev)
                    parent.addChild(item, index)
                    trailing.forEach { item.addChild(it) }
                }
                is TextLine -> if (parentIsHeading && prev.text.isNotBlank()) {
                    // After a paragraph: separate the new list from it.
                    parent.addChild(blank, index)
                    parent.addChild(item, index + 1)
                } else parent.addChild(item, index)
                null -> parent.addChild(item, index)
            }
        }
        doc.structureModified = true
        return item
    }

    // ---------------------------------------------------------------- deleting (FR-20)

    fun delete(item: SpecItem) {
        val parent = item.parent ?: return
        val index = parent.children.indexOf(item)
        val trailing = if (item.isCheckbox) takeTrailingBlanks(item) else emptyList()
        parent.children.removeAt(index)
        trailing.reversed().forEach { parent.addChild(it, index) }
        doc.structureModified = true
    }

    // ---------------------------------------------------------------- moving (FR-21)

    fun canMove(item: SpecItem, up: Boolean): Boolean = swapPartner(item, up) != null

    fun move(item: SpecItem, up: Boolean): Boolean {
        val other = swapPartner(item, up) ?: return false
        val parent = item.parent!!
        val (first, second) = if (up) other to item else item to other
        val firstTrailing = if (first.isCheckbox) takeTrailingBlanks(first) else emptyList()
        val secondTrailing = if (second.isCheckbox) takeTrailingBlanks(second) else emptyList()
        val i = parent.children.indexOf(first)
        val j = parent.children.indexOf(second)
        parent.children[i] = second
        parent.children[j] = first
        // Blank lines stay where they were in the text: whatever is now first gets the old first's trailing blanks.
        firstTrailing.forEach { second.addChild(it) }
        secondTrailing.forEach { first.addChild(it) }
        if (first.isHeading) ensureHeadingSeparated(parent)
        doc.structureModified = true
        return true
    }

    private fun swapPartner(item: SpecItem, up: Boolean): SpecItem? {
        val parent = item.parent ?: return null
        val siblings = parent.childItems.filter { it.isHeading == item.isHeading }
        val idx = siblings.indexOf(item)
        return siblings.getOrNull(if (up) idx - 1 else idx + 1)
    }

    /** After swapping heading sections, make sure every heading sibling is preceded by a blank line. */
    private fun ensureHeadingSeparated(parent: SpecItem) {
        var i = 1
        while (i < parent.children.size) {
            val node = parent.children[i]
            if (node is SpecItem && node.isHeading) {
                val prevLast = lastLineOfNode(parent.children[i - 1])
                if (prevLast != null && prevLast.isNotBlank()) {
                    val prev = parent.children[i - 1]
                    if (prev is SpecItem) prev.deepestLast().addChild(blank) else { parent.addChild(blank, i); i++ }
                }
            }
            i++
        }
    }

    // ---------------------------------------------------------------- indent / outdent (FR-21a)

    /** The task-list sibling [item] would become a child of, or null when it cannot be indented. */
    private fun indentTarget(item: SpecItem): SpecItem? {
        if (!item.isCheckbox) return null
        val parent = item.parent ?: return null
        val prev = parent.children.getOrNull(parent.children.indexOf(item) - 1) as? SpecItem ?: return null
        return prev.takeIf { it.isCheckbox }
    }

    fun canIndent(item: SpecItem): Boolean = indentTarget(item) != null

    fun canOutdent(item: SpecItem): Boolean = item.isCheckbox && item.parent?.isCheckbox == true

    /** Makes [item] the last child of the task-list sibling directly above it. */
    fun indent(item: SpecItem): Boolean {
        val target = indentTarget(item) ?: return false
        val ts = target.style as ItemStyle.Checkbox
        val childIndent = (target.childItems.firstOrNull { it.isCheckbox }?.style as? ItemStyle.Checkbox)?.indent
            ?: (ts.indent + " ".repeat(ts.marker.length + 1))
        val oldInferred = inferredKind(item)
        item.parent!!.children.remove(item)
        target.addChild(item)
        reindent(item, SpecParser.indentWidth(childIndent) - SpecParser.indentWidth((item.style as ItemStyle.Checkbox).indent))
        adoptInferredKind(item, oldInferred)
        doc.structureModified = true
        return true
    }

    /** Makes [item] the next sibling of its task-list parent, after that parent's whole subtree. */
    fun outdent(item: SpecItem): Boolean {
        if (!canOutdent(item)) return false
        val parent = item.parent!!
        val grand = parent.parent ?: return false
        val oldInferred = inferredKind(item)
        // Blank lines stay where they are in the text, as for delete / move.
        val index = parent.children.indexOf(item)
        val ownTrailing = takeTrailingBlanks(item)
        parent.children.removeAt(index)
        ownTrailing.reversed().forEach { parent.addChild(it, index) }
        val parentTrailing = takeTrailingBlanks(parent)
        grand.addChild(item, grand.children.indexOf(parent) + 1)
        parentTrailing.forEach { item.deepestLast().addChild(it) }
        val ps = parent.style as ItemStyle.Checkbox
        reindent(item, SpecParser.indentWidth(ps.indent) - SpecParser.indentWidth((item.style as ItemStyle.Checkbox).indent))
        adoptInferredKind(item, oldInferred)
        doc.structureModified = true
        return true
    }

    /** Shifts the item line, all descendant lines and every non-blank owned text line by [delta] columns. */
    private fun reindent(item: SpecItem, delta: Int) {
        val s = item.style as ItemStyle.Checkbox
        item.style = s.copy(indent = " ".repeat((SpecParser.indentWidth(s.indent) + delta).coerceAtLeast(0)))
        item.modified = true
        for (i in item.children.indices) {
            when (val c = item.children[i]) {
                is SpecItem -> reindent(c, delta)
                is TextLine -> if (c.text.isNotBlank()) {
                    val body = c.text.trimStart(' ', '\t')
                    val width = SpecParser.indentWidth(c.text)
                    item.children[i] = TextLine(" ".repeat((width + delta).coerceAtLeast(0)) + body).also { it.parent = item }
                }
            }
        }
    }

    /** An item without an explicit kind follows the kind inferred for its new position (Task <-> Subtask). */
    private fun adoptInferredKind(item: SpecItem, oldInferred: ItemKind) {
        if (item.prefixRaw.isEmpty() && item.kind == oldInferred) item.kind = inferredKind(item)
    }

    // ---------------------------------------------------------------- helpers

    fun inferredKind(item: SpecItem): ItemKind = when {
        item.isHeading -> ItemKind.SECTION
        item.parent?.isCheckbox == true -> ItemKind.SUBTASK
        else -> ItemKind.TASK
    }

    private fun prefixFor(kind: ItemKind, inferred: ItemKind) =
        if (kind == inferred || kind.prefix == null) "" else "${kind.prefix}: "

    private fun newHeading(level: Int, leading: String, title: String, kind: ItemKind, withCheckbox: Boolean) =
        SpecItem(
            ItemStyle.Heading(level, leading, withCheckbox), kind, sanitize(title),
            if (withCheckbox) false else null, prefixRaw = prefixFor(kind, ItemKind.SECTION),
        )

    private fun newCheckbox(indent: String, marker: String, title: String, kind: ItemKind, inferred: ItemKind): SpecItem {
        val k = if (kind == ItemKind.SECTION) inferred else kind
        return SpecItem(ItemStyle.Checkbox(indent, marker), k, sanitize(title), false, prefixRaw = prefixFor(k, inferred))
    }

    private fun sanitize(s: String) = s.replace(Regex("[\r\n]+"), " ").trim()

    private fun SpecItem.deepestLast(): SpecItem {
        val last = children.lastOrNull()
        return if (last is SpecItem) last.deepestLast() else this
    }

    /** Removes blank text lines at the very end of [item]'s subtree and returns them in order. */
    private fun takeTrailingBlanks(item: SpecItem): List<TextLine> {
        val result = ArrayList<TextLine>()
        while (true) {
            val owner = item.deepestLast()
            val last = owner.children.lastOrNull()
            if (last is TextLine && last.text.isBlank()) {
                owner.children.removeAt(owner.children.size - 1)
                result.add(0, last)
            } else break
        }
        return result
    }

    private fun endsWithBlank(item: SpecItem): Boolean = lastLineOf(item)?.isBlank() ?: false

    private fun lastLineOf(item: SpecItem): String? =
        item.children.lastOrNull()?.let { lastLineOfNode(it) } ?: item.originalLine

    private fun lastLineOfNode(node: SpecNode): String? = when (node) {
        is TextLine -> node.text
        is SpecItem -> lastLineOf(node) ?: SpecSerializer.renderLine(node)
    }
}
