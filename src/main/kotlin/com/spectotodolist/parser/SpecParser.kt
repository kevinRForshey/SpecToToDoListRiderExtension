package com.spectotodolist.parser

import com.spectotodolist.model.ItemKind
import com.spectotodolist.model.ItemStyle
import com.spectotodolist.model.SpecDocument
import com.spectotodolist.model.SpecItem
import com.spectotodolist.model.TextLine
import com.spectotodolist.model.addChild

/**
 * Parses Markdown into a [SpecDocument] (spec §3).
 *
 * Every source line becomes exactly one node (a [SpecItem] or a [TextLine]) and the pre-order traversal of the
 * tree reproduces the lines in order, which makes the round-trip invariant (NFR-2) hold by construction.
 */
object SpecParser {
    // Trailing whitespace is trimmed in code, not with a lazy `(.*?)[ \t]*$`, which backtracks quadratically on long
    // lines (a hostile spec could freeze the IDE, since parsing runs on the EDT).
    private val HEADING = Regex("""^( {0,3})(#{1,6})(?:[ \t]+(.*))?$""")
    private val CHECKBOX = Regex("""^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\](?:[ \t]+(.*))?$""")
    private val HEADING_CHECKBOX = Regex("""^\[([ xX])\](?:[ \t]+(.*))?$""")
    private val FENCE = Regex("""^ {0,3}(`{3,}|~{3,})""")
    private val KIND_PREFIX = Regex(
        """^(?:\*\*|__)?(epic|feature|story|task|sub-?task|bug|chore|milestone)""" +
            """(?:(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?|[ \t]+[-–—][ \t]+)[ \t]*""",
        RegexOption.IGNORE_CASE,
    )

    fun parse(text: String): SpecDocument {
        val lineSeparator = if (text.contains("\r\n")) "\r\n" else "\n"
        val trailingNewline = text.endsWith("\n")
        val rawLines = if (text.isEmpty()) emptyList() else text.split('\n').let { if (trailingNewline) it.dropLast(1) else it }

        val root = SpecDocument.newRoot()
        val stack = ArrayDeque<SpecItem>().apply { addLast(root) }
        var fence: String? = null

        rawLines.forEachIndexed { lineNo, raw ->
            val line = raw.removeSuffix("\r")

            val open = fence
            if (open != null) {
                stack.last().addChild(TextLine(raw))
                val m = FENCE.find(line)
                if (m != null && m.groupValues[1][0] == open[0] && m.groupValues[1].length >= open.length &&
                    line.substring(m.range.last + 1).isBlank()
                ) fence = null
                return@forEachIndexed
            }

            FENCE.find(line)?.let { m ->
                // A fence closes any open task-list context when it is not indented under it.
                popCheckboxesForIndent(stack, indentWidth(line))
                stack.last().addChild(TextLine(raw))
                fence = m.groupValues[1]
                return@forEachIndexed
            }

            HEADING.matchEntire(line)?.let { m ->
                val level = m.groupValues[2].length
                while (stack.size > 1) {
                    val top = stack.last()
                    val s = top.style
                    if (s is ItemStyle.Heading && s.level < level) break
                    stack.removeLast()
                }
                var content = m.groupValues[3].trimEnd(' ', '\t')
                var checked: Boolean? = null
                var checkedChar = 'x'
                HEADING_CHECKBOX.matchEntire(content)?.let { cb ->
                    checkedChar = cb.groupValues[1][0]
                    checked = checkedChar != ' '
                    content = cb.groupValues[2]
                }
                val (kind, prefix, title) = splitKind(content, ItemKind.SECTION)
                val item = SpecItem(
                    style = ItemStyle.Heading(level, m.groupValues[1], hasCheckbox = checked != null),
                    kind = kind, title = title, checked = checked, prefixRaw = prefix,
                    originalLine = raw, sourceLine = lineNo,
                ).also { if (checked == true) it.checkedChar = checkedChar }
                stack.last().addChild(item)
                stack.addLast(item)
                return@forEachIndexed
            }

            CHECKBOX.matchEntire(line)?.let { m ->
                val indent = m.groupValues[1]
                popCheckboxesForIndent(stack, indentWidth(indent))
                val parent = stack.last()
                val defaultKind = if (parent.isCheckbox) ItemKind.SUBTASK else ItemKind.TASK
                val (kind, prefix, title) = splitKind(m.groupValues[4], defaultKind)
                val c = m.groupValues[3][0]
                val item = SpecItem(
                    style = ItemStyle.Checkbox(indent, m.groupValues[2]),
                    kind = kind, title = title, checked = c != ' ', prefixRaw = prefix,
                    originalLine = raw, sourceLine = lineNo,
                ).also { if (c != ' ') it.checkedChar = c }
                parent.addChild(item)
                stack.addLast(item)
                return@forEachIndexed
            }

            // Opaque text (SF-10). Blank lines stay with the current owner; non-blank text that is not indented
            // deeper than the open task-list item ends that item's ownership.
            if (line.isNotBlank()) popCheckboxesForIndent(stack, indentWidth(line))
            stack.last().addChild(TextLine(raw))
        }

        return SpecDocument(root, lineSeparator, trailingNewline)
    }

    /** Pops task-list items whose indentation is >= [width]; they cannot own a line at that indentation. */
    private fun popCheckboxesForIndent(stack: ArrayDeque<SpecItem>, width: Int) {
        while (stack.size > 1) {
            val s = stack.last().style
            if (s is ItemStyle.Checkbox && indentWidth(s.indent) >= width) stack.removeLast() else break
        }
    }

    fun indentWidth(s: String): Int {
        var w = 0
        for (ch in s) {
            when (ch) {
                ' ' -> w++
                '\t' -> w += 4 - (w % 4)
                else -> return w
            }
        }
        return w
    }

    data class KindSplit(val kind: ItemKind, val prefixRaw: String, val title: String)

    fun splitKind(content: String, default: ItemKind): KindSplit {
        val m = KIND_PREFIX.find(content) ?: return KindSplit(default, "", content)
        val kind = ItemKind.fromPrefix(m.groupValues[1]) ?: return KindSplit(default, "", content)
        val title = content.substring(m.range.last + 1)
        if (title.isEmpty() && !m.value.contains(':')) return KindSplit(default, "", content)
        return KindSplit(kind, m.value, title)
    }
}
