package com.spectotodolist.model

/** The type of a spec item (SF-2, SF-3, SF-7). */
enum class ItemKind(val displayName: String, val pluralName: String, val prefix: String?) {
    EPIC("Epic", "Epics", "Epic"),
    FEATURE("Feature", "Features", "Feature"),
    STORY("Story", "Stories", "Story"),
    TASK("Task", "Tasks", "Task"),
    SUBTASK("Subtask", "Subtasks", "Subtask"),
    BUG("Bug", "Bugs", "Bug"),
    CHORE("Chore", "Chores", "Chore"),
    MILESTONE("Milestone", "Milestones", "Milestone"),
    SECTION("Section", "Sections", null);

    companion object {
        fun fromPrefix(word: String): ItemKind? = when (word.lowercase()) {
            "epic" -> EPIC
            "feature" -> FEATURE
            "story" -> STORY
            "task" -> TASK
            "subtask", "sub-task" -> SUBTASK
            "bug" -> BUG
            "chore" -> CHORE
            "milestone" -> MILESTONE
            else -> null
        }
    }
}

/** How an item is written in Markdown. */
sealed interface ItemStyle {
    /** ATX heading. [hasCheckbox] = SF-4 `## [x] Title`. */
    data class Heading(val level: Int, val leading: String = "", val hasCheckbox: Boolean = false) : ItemStyle

    /** GFM task-list line. [indent] is the leading whitespace, [marker] is `-`, `*`, `+`, `1.` … */
    data class Checkbox(val indent: String, val marker: String) : ItemStyle
}

/** A node in the document tree. Pre-order traversal of all nodes yields the document lines in order. */
sealed class SpecNode {
    var parent: SpecItem? = null
        internal set
}

/** An opaque line preserved byte-for-byte (SF-10). */
class TextLine(val text: String) : SpecNode() {
    override fun toString() = "TextLine($text)"
}

/**
 * A recognised item: heading or task-list line.
 *
 * [originalLine] is the exact source text; it is re-emitted verbatim unless [modified] is set (FR-24).
 */
class SpecItem(
    var style: ItemStyle,
    kind: ItemKind,
    title: String,
    checked: Boolean?,
    /** Kind prefix exactly as written, e.g. `"Task: "` or `"**Bug** - "`; empty if none. */
    var prefixRaw: String = "",
    /** Whether the kind was written explicitly (prefix present) rather than inferred. */
    var explicitKind: Boolean = prefixRaw.isNotEmpty(),
    var originalLine: String? = null,
    /** 0-based line number in the source text the model was parsed from; -1 for new items. */
    var sourceLine: Int = -1,
) : SpecNode() {
    val children: MutableList<SpecNode> = mutableListOf()

    var kind: ItemKind = kind
        internal set
    var title: String = title
        internal set

    /** Own checkbox state; null when the item has no checkbox (plain heading). */
    var checked: Boolean? = checked
        internal set

    /** Character used inside the brackets when checked (`x` or `X`), preserved for round-trips. */
    var checkedChar: Char = 'x'

    /** True when the line must be regenerated on serialisation. */
    var modified: Boolean = originalLine == null
        internal set

    val isHeading get() = style is ItemStyle.Heading
    val isCheckbox get() = style is ItemStyle.Checkbox
    val hasOwnCheckbox get() = checked != null

    val childItems: List<SpecItem> get() = children.filterIsInstance<SpecItem>()

    fun descendants(): Sequence<SpecItem> = sequence {
        for (c in childItems) {
            yield(c)
            yieldAll(c.descendants())
        }
    }

    /** All items that carry a checkbox: this one (if any) plus descendants. */
    fun checkableItems(): Sequence<SpecItem> =
        (if (hasOwnCheckbox) sequenceOf(this) else emptySequence()) + descendants().filter { it.hasOwnCheckbox }

    /** Effective status: own checkbox if present (and no checkable descendants), otherwise derived. */
    val status: Status
        get() {
            val desc = descendants().filter { it.hasOwnCheckbox }.toList()
            if (desc.isEmpty()) return when (checked) {
                true -> Status.DONE
                false -> Status.OPEN
                null -> Status.NONE
            }
            val all = if (hasOwnCheckbox) desc + this else desc
            val done = all.count { it.checked == true }
            return when (done) {
                0 -> Status.OPEN
                all.size -> Status.DONE
                else -> Status.PARTIAL
            }
        }

    /** Ancestors from the root down to (excluding) this item. */
    fun path(): List<SpecItem> = generateSequence(parent) { it.parent }.toList().reversed()

    override fun toString() = "SpecItem($kind '$title' checked=$checked)"

    enum class Status { DONE, OPEN, PARTIAL, NONE }
}

/** Parsed spec. [root] is a synthetic container whose children are the top-level nodes. */
class SpecDocument(
    val root: SpecItem,
    val lineSeparator: String,
    val trailingNewline: Boolean,
) {
    fun allItems(): Sequence<SpecItem> = root.descendants()

    val isModified: Boolean get() = structureModified || allItems().any { it.modified }

    /** Set when items were added, removed or moved. */
    var structureModified: Boolean = false
        internal set

    fun progress(): Pair<Int, Int> {
        val checkable = allItems().filter { it.hasOwnCheckbox }.toList()
        return checkable.count { it.checked == true } to checkable.size
    }

    companion object {
        fun newRoot() = SpecItem(ItemStyle.Heading(0), ItemKind.SECTION, "", null, originalLine = "")
    }
}

internal fun SpecItem.addChild(node: SpecNode, index: Int = children.size) {
    node.parent = this
    children.add(index, node)
}
