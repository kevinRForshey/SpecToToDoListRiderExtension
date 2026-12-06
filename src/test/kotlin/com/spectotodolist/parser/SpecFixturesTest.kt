package com.spectotodolist.parser

import com.spectotodolist.model.ItemKind
import com.spectotodolist.model.SpecDocument
import com.spectotodolist.model.SpecItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Runs the shared fixtures in `spec-fixtures/` (format: spec-fixtures/README.md). The VS Code extension's TypeScript
 * engine runs the same files in `vscode/test/engine/fixtures.test.ts`, so both engines meet identical expectations.
 */
class SpecFixturesTest {

    private val dir = File("spec-fixtures")
    private fun read(name: String) = File(dir, name).readText()

    private fun outline(doc: SpecDocument): String = buildString {
        fun visit(item: SpecItem, depth: Int) {
            for (c in item.childItems) {
                append("  ".repeat(depth)).append(c.kind.displayName).append(':').append(c.title)
                c.checked?.let { append(if (it) " [x]" else " [ ]") }
                append('\n')
                visit(c, depth + 1)
            }
        }
        visit(doc.root, 0)
    }

    private fun SpecDocument.find(title: String): SpecItem =
        allItems().firstOrNull { it.title == title } ?: error("no item titled '$title'")

    private fun apply(doc: SpecDocument, line: String) {
        val parts = line.split(" | ").map { it.trim() }
        val args = parts.drop(1)
        val e = SpecEditor(doc)
        when (parts[0]) {
            "check" -> e.setChecked(doc.find(args[0]), args[1] == "true")
            "rename" -> e.rename(doc.find(args[0]), args[1])
            "kind" -> e.setKind(doc.find(args[0]), ItemKind.valueOf(args[1]))
            "addSibling" -> e.addSibling(if (args[0] == "*") null else doc.find(args[0]), args[1], ItemKind.valueOf(args[2]))
            "addChild" -> e.addChild(if (args[0] == "*") doc.root else doc.find(args[0]), args[1], ItemKind.valueOf(args[2]), args[3] == "heading")
            "delete" -> e.delete(doc.find(args[0]))
            "move" -> e.move(doc.find(args[0]), args[1] == "up")
            "indent" -> e.indent(doc.find(args[0]))
            "outdent" -> e.outdent(doc.find(args[0]))
            else -> error("unknown operation '${parts[0]}'")
        }
    }

    @Test fun `shared fixtures pass`() {
        val files = dir.list()?.sorted() ?: error("spec-fixtures/ not found from ${File(".").absolutePath}")
        val inputs = files.filter { it.endsWith(".md") && !it.endsWith(".expected.md") && it != "README.md" }
        assertTrue("too few fixtures", inputs.size > 5)

        for (input in inputs) {
            val name = input.removeSuffix(".md")
            val text = read(input)
            assertEquals("$input must round-trip", text, SpecSerializer.serialize(SpecParser.parse(text)))

            if (File(dir, "$name.outline").exists()) {
                assertEquals("$name.outline", read("$name.outline"), outline(SpecParser.parse(text)))
            }

            for (ops in files.filter { it.startsWith("$name.") && it.endsWith(".ops") }) {
                val case = ops.removeSuffix(".ops")
                val doc = SpecParser.parse(text)
                read(ops).lines().filter { it.isNotBlank() && !it.startsWith("#") }.forEach { apply(doc, it) }
                val out = SpecSerializer.serialize(doc)
                assertEquals(ops, read("$case.expected.md"), out)
                assertEquals("$ops: model and re-parsed text diverge", outline(doc), outline(SpecParser.parse(out)))
            }
        }
    }
}
