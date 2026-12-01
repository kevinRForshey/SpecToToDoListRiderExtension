package com.spectotodolist.parser

import com.spectotodolist.model.ItemStyle
import com.spectotodolist.model.SpecDocument
import com.spectotodolist.model.SpecItem
import com.spectotodolist.model.TextLine

/** Turns a [SpecDocument] back into text, regenerating only modified item lines (FR-24, NFR-2). */
object SpecSerializer {

    fun serialize(doc: SpecDocument): String = buildString {
        val lines = lines(doc)
        lines.forEachIndexed { i, l ->
            if (i > 0) append('\n')
            append(l)
        }
        if (doc.trailingNewline && lines.isNotEmpty()) append('\n')
    }

    /** Lines in document order (each may end with `\r` for CRLF documents). */
    fun lines(doc: SpecDocument): List<String> {
        val out = ArrayList<String>()
        val cr = if (doc.lineSeparator == "\r\n") "\r" else ""
        fun visit(item: SpecItem) {
            for (child in item.children) when (child) {
                is TextLine -> out += child.text
                is SpecItem -> {
                    out += if (!child.modified && child.originalLine != null) child.originalLine!! else renderLine(child) + cr
                    visit(child)
                }
            }
        }
        visit(doc.root)
        return out
    }

    /** Renders an item's own line (without line terminator). */
    fun renderLine(item: SpecItem): String {
        val box = when (item.checked) {
            true -> "[${item.checkedChar}] "
            false -> "[ ] "
            null -> ""
        }
        return when (val s = item.style) {
            is ItemStyle.Heading -> s.leading + "#".repeat(s.level.coerceIn(1, 6)) + " " + box + item.prefixRaw + item.title
            is ItemStyle.Checkbox -> s.indent + s.marker + " " + box + item.prefixRaw + item.title
        }.trimEnd()
    }
}
