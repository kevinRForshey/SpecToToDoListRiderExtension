package com.spectotodolist.parser

import com.spectotodolist.model.ItemKind
import com.spectotodolist.model.ItemStyle
import com.spectotodolist.model.SpecDocument
import com.spectotodolist.model.SpecItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpecEngineTest {

    private val example = """
        |# Product Spec
        |
        |## Epic: Checkout
        |Some description that is preserved.
        |
        |### Feature: Payment
        |- [x] Task: Integrate gateway
        |  - [x] Sandbox account
        |  - [ ] Production keys
        |- [ ] Bug: Double charge on retry
        |
        |### [ ] Feature: Receipts
        |""".trimMargin()

    private fun SpecDocument.find(title: String): SpecItem = allItems().first { it.title == title }
    private fun roundTrip(text: String) = assertEquals(text, SpecSerializer.serialize(SpecParser.parse(text)))

    /** Structural dump: one line per item, indented by depth. */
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

    private fun reparsesIdentically(doc: SpecDocument) {
        val text = SpecSerializer.serialize(doc)
        assertEquals("model and re-parsed text diverge:\n$text", outline(doc), outline(SpecParser.parse(text)))
    }

    // ------------------------------------------------------------------ round trip (NFR-2, SF-10..SF-12)

    @Test fun `round trips the example`() = roundTrip(example)

    @Test fun `round trips odd inputs`() {
        listOf(
            "", "\n", "\n\n", "no newline", "- [ ] a", "- [ ] a\n",
            "# T\r\n\r\n- [x] a\r\n  - [ ] b\r\n", "# T\r\n- [ ] a",
            "  -   [X]   spaced   \n\t- [ ] tab\n", "1. [ ] one\n2) [x] two\n",
            "```\n- [ ] not an item\n# nor a heading\n```\n- [ ] item\n",
            "~~~~md\n```\n- [ ] still code\n~~~~\n", "#NoSpace\n####### seven\n",
            "| a | b |\n|---|---|\n| - [ ] x | y |\n", "## [x] Task: done heading\n## [ ]\n## Epic:\n",
            "- [ ]\n- [x]   \n", "**Epic:** bold\n- [ ] **Bug** - thing\n",
        ).forEach { roundTrip(it) }
    }

    @Test fun `round trips the project spec`() {
        val spec = java.io.File("SPEC.md")
        if (spec.exists()) roundTrip(spec.readText())
    }

    // ------------------------------------------------------------------ parsing (SF-1..SF-11, AC-1)

    @Test fun `parses example hierarchy and kinds`() {
        val doc = SpecParser.parse(example)
        assertEquals(
            """
            |Section:Product Spec
            |  Epic:Checkout
            |    Feature:Payment
            |      Task:Integrate gateway [x]
            |        Subtask:Sandbox account [x]
            |        Subtask:Production keys [ ]
            |      Bug:Double charge on retry [ ]
            |    Feature:Receipts [ ]
            |""".trimMargin(),
            outline(doc),
        )
        assertEquals(2 to 5, doc.progress())
        assertEquals(SpecItem.Status.PARTIAL, doc.find("Payment").status)
        assertEquals(SpecItem.Status.PARTIAL, doc.find("Integrate gateway").status)
        assertEquals(SpecItem.Status.DONE, doc.find("Sandbox account").status)
        assertEquals(SpecItem.Status.OPEN, doc.find("Receipts").status)
    }

    @Test fun `kind prefixes`() {
        val doc = SpecParser.parse(
            "- [ ] epic: a\n- [ ] **Story:** b\n- [ ] **Chore**: c\n- [ ] Bug - d\n- [ ] Sub-task: e\n- [ ] Tasks: f\n- [ ] Taskforce g\n",
        )
        assertEquals(
            listOf(ItemKind.EPIC, ItemKind.STORY, ItemKind.CHORE, ItemKind.BUG, ItemKind.SUBTASK, ItemKind.TASK, ItemKind.TASK),
            doc.allItems().map { it.kind }.toList(),
        )
        assertEquals(listOf("a", "b", "c", "d", "e", "Tasks: f", "Taskforce g"), doc.allItems().map { it.title }.toList())
    }

    @Test fun `code fences hide items`() {
        val doc = SpecParser.parse("```\n- [ ] hidden\n```\n- [ ] shown\n")
        assertEquals(listOf("shown"), doc.allItems().map { it.title }.toList())
    }

    @Test fun `text ownership follows indentation`() {
        val doc = SpecParser.parse("- [ ] a\n  continuation\nparagraph\n")
        val a = doc.find("a")
        assertEquals(1, a.children.size)
        assertEquals(2, doc.root.children.size)
    }

    @Test fun `headings nest by level`() {
        val doc = SpecParser.parse("# A\n### B\n## C\n#### D\n# E\n")
        assertEquals("Section:A\n  Section:B\n  Section:C\n    Section:D\nSection:E\n", outline(doc))
        assertNull(doc.find("A").checked)
        assertEquals(SpecItem.Status.NONE, doc.find("A").status)
    }

    // ------------------------------------------------------------------ editing (FR-14..FR-21, AC-2..AC-4)

    @Test fun `AC-2 checking one item changes one character`() {
        val doc = SpecParser.parse(example)
        assertTrue(SpecEditor(doc).setChecked(doc.find("Production keys"), true))
        val out = SpecSerializer.serialize(doc)
        assertEquals(example.length, out.length)
        assertEquals(1, example.indices.count { example[it] != out[it] })
    }

    @Test fun `AC-3 unchecking a parent unchecks descendants`() {
        val doc = SpecParser.parse(example)
        SpecEditor(doc).setChecked(doc.find("Integrate gateway"), false)
        val out = SpecSerializer.serialize(doc)
        assertTrue(out.contains("- [ ] Task: Integrate gateway\n  - [ ] Sandbox account\n  - [ ] Production keys\n"))
        assertEquals(0 to 5, doc.progress())
    }

    @Test fun `checking a heading checks its own box and descendants`() {
        val doc = SpecParser.parse(example)
        SpecEditor(doc).setChecked(doc.find("Checkout"), true)
        assertEquals(5 to 5, doc.progress())
        assertTrue(SpecSerializer.serialize(doc).contains("### [x] Feature: Receipts"))
    }

    @Test fun `FR-16a checking a plain heading adds its own checkbox`() {
        val doc = SpecParser.parse("## Overview\nText\n### Epic: Empty\n")
        val e = SpecEditor(doc)
        assertTrue(e.setChecked(doc.find("Overview"), true))
        assertEquals("## [x] Overview\nText\n### Epic: Empty\n", SpecSerializer.serialize(doc))
        reparsesIdentically(doc)
    }

    @Test fun `uppercase X is preserved when untouched and when rechecked`() {
        val doc = SpecParser.parse("- [X] a\n- [X] b\n")
        val e = SpecEditor(doc)
        e.setChecked(doc.find("b"), false)
        e.setChecked(doc.find("b"), true)
        assertEquals("- [X] a\n- [X] b\n", SpecSerializer.serialize(doc))
    }

    @Test fun `rename and retype`() {
        val doc = SpecParser.parse(example)
        val e = SpecEditor(doc)
        e.rename(doc.find("Double charge on retry"), "Double\ncharge ")
        e.setKind(doc.find("Double charge"), ItemKind.TASK)
        e.setKind(doc.find("Production keys"), ItemKind.BUG)
        e.setKind(doc.find("Checkout"), ItemKind.SECTION)
        val out = SpecSerializer.serialize(doc)
        assertTrue(out, out.contains("\n- [ ] Double charge\n"))
        assertTrue(out, out.contains("  - [ ] Bug: Production keys\n"))
        assertTrue(out, out.contains("\n## Checkout\n"))
        reparsesIdentically(doc)
    }

    @Test fun `CRLF documents get CRLF on regenerated lines`() {
        val doc = SpecParser.parse("# T\r\n- [ ] a\r\n")
        val e = SpecEditor(doc)
        e.setChecked(doc.find("a"), true)
        e.addSibling(doc.find("a"), "b", ItemKind.TASK)
        assertEquals("# T\r\n- [x] a\r\n- [ ] b\r\n", SpecSerializer.serialize(doc))
    }

    @Test fun `add sibling and child task-list items`() {
        val doc = SpecParser.parse(example)
        val e = SpecEditor(doc)
        e.addSibling(doc.find("Double charge on retry"), "New bug", ItemKind.BUG)
        e.addChild(doc.find("Production keys"), "Rotate", ItemKind.SUBTASK, asHeading = false)
        e.addChild(doc.find("Payment"), "Refunds", ItemKind.TASK, asHeading = false)
        e.addChild(doc.find("Receipts"), "Email receipt", ItemKind.TASK, asHeading = false)
        val out = SpecSerializer.serialize(doc)
        assertEquals(
            example
                .replace("  - [ ] Production keys\n", "  - [ ] Production keys\n    - [ ] Rotate\n")
                .replace("- [ ] Bug: Double charge on retry\n", "- [ ] Bug: Double charge on retry\n- [ ] Bug: New bug\n- [ ] Refunds\n")
                .replace("### [ ] Feature: Receipts\n", "### [ ] Feature: Receipts\n- [ ] Email receipt\n"),
            out,
        )
        assertTrue(doc.isModified)
        reparsesIdentically(doc)
    }

    @Test fun `add child under heading with paragraph and sub-headings`() {
        val doc = SpecParser.parse("## Epic: A\nIntro text.\n\n### Feature: B\n- [ ] x\n")
        val e = SpecEditor(doc)
        e.addChild(doc.find("A"), "direct task", ItemKind.TASK, asHeading = false)
        e.addChild(doc.find("A"), "C", ItemKind.FEATURE, asHeading = true)
        assertEquals(
            "## Epic: A\nIntro text.\n\n- [ ] direct task\n\n### Feature: B\n- [ ] x\n\n### Feature: C\n",
            SpecSerializer.serialize(doc),
        )
        reparsesIdentically(doc)
    }

    @Test fun `add heading sibling and top-level item`() {
        val doc = SpecParser.parse(example)
        val e = SpecEditor(doc)
        e.addSibling(doc.find("Payment"), "Shipping", ItemKind.FEATURE)
        e.addSibling(null, "Appendix", ItemKind.SECTION)
        reparsesIdentically(doc)
        val out = SpecSerializer.serialize(doc)
        assertTrue(out, out.contains("- [ ] Bug: Double charge on retry\n\n### Feature: Shipping\n\n### [ ] Feature: Receipts\n"))
        assertTrue(out, out.endsWith("\n# Appendix\n"))

        val empty = SpecParser.parse("")
        SpecEditor(empty).addSibling(null, "first", ItemKind.TASK)
        assertEquals("- [ ] first", SpecSerializer.serialize(empty))
    }

    @Test fun `delete keeps separating blank lines`() {
        val doc = SpecParser.parse(example)
        val e = SpecEditor(doc)
        e.delete(doc.find("Double charge on retry"))
        e.delete(doc.find("Integrate gateway"))
        assertEquals(
            "# Product Spec\n\n## Epic: Checkout\nSome description that is preserved.\n\n### Feature: Payment\n\n### [ ] Feature: Receipts\n",
            SpecSerializer.serialize(doc),
        )
        e.delete(doc.find("Checkout"))
        assertEquals("# Product Spec\n\n", SpecSerializer.serialize(doc))
    }

    @Test fun `move task-list items and headings`() {
        val doc = SpecParser.parse(example)
        val e = SpecEditor(doc)
        assertFalse(e.canMove(doc.find("Integrate gateway"), up = true))
        assertTrue(e.move(doc.find("Double charge on retry"), up = true))
        var out = SpecSerializer.serialize(doc)
        assertTrue(out, out.contains("### Feature: Payment\n- [ ] Bug: Double charge on retry\n- [x] Task: Integrate gateway\n  - [x] Sandbox account\n  - [ ] Production keys\n\n### [ ] Feature: Receipts"))
        reparsesIdentically(doc)

        assertTrue(e.move(doc.find("Payment"), up = false))
        out = SpecSerializer.serialize(doc)
        assertTrue(out, out.contains("preserved.\n\n### [ ] Feature: Receipts\n\n### Feature: Payment\n- [ ] Bug"))
        reparsesIdentically(doc)
        assertFalse(e.canMove(doc.find("Payment"), up = false))
    }

    @Test fun `FR-21a indent and outdent task-list items`() {
        val text = "## Plan\n- [ ] A\n  note for A\n- [x] B\n  continued B\n  - [ ] B1\n- [ ] C\n"
        val doc = SpecParser.parse(text)
        val e = SpecEditor(doc)
        assertFalse(e.canIndent(doc.find("A")))
        assertFalse(e.canOutdent(doc.find("A")))

        assertTrue(e.indent(doc.find("B")))
        assertEquals("## Plan\n- [ ] A\n  note for A\n  - [x] B\n    continued B\n    - [ ] B1\n- [ ] C\n", SpecSerializer.serialize(doc))
        assertEquals(ItemKind.SUBTASK, doc.find("B").kind)
        reparsesIdentically(doc)

        assertTrue(e.outdent(doc.find("B")))
        assertEquals(text, SpecSerializer.serialize(doc))
        assertEquals(ItemKind.TASK, doc.find("B").kind)
        reparsesIdentically(doc)
    }

    @Test fun `FR-21a outdent goes after the parent subtree and keeps explicit kinds`() {
        val doc = SpecParser.parse("- [ ] P\n  - [ ] Bug: X\n  - [ ] Y\n\n- [ ] Q\n")
        val e = SpecEditor(doc)
        assertTrue(e.outdent(doc.find("X")))
        assertEquals("- [ ] P\n  - [ ] Y\n- [ ] Bug: X\n\n- [ ] Q\n", SpecSerializer.serialize(doc))
        assertEquals(ItemKind.BUG, doc.find("X").kind)
        reparsesIdentically(doc)
    }

    @Test fun `FR-21a indent is blocked by paragraph text and headings`() {
        val doc = SpecParser.parse("- [ ] A\n\nParagraph\n\n- [ ] B\n## H\n")
        val e = SpecEditor(doc)
        assertFalse(e.canIndent(doc.find("B")))
        assertFalse(e.canIndent(doc.find("H")))
    }

    @Test fun `AC-4 random edit sequences stay consistent with re-parse`() {
        val rnd = java.util.Random(42)
        repeat(200) {
            val doc = SpecParser.parse(example)
            val e = SpecEditor(doc)
            repeat(8) {
                val items = doc.allItems().toList()
                val target = items.getOrNull(if (items.isEmpty()) 0 else rnd.nextInt(items.size))
                when (rnd.nextInt(9)) {
                    0 -> target?.let { e.setChecked(it, rnd.nextBoolean()) }
                    1 -> target?.let { e.rename(it, "renamed ${rnd.nextInt(100)}") }
                    2 -> target?.let { e.setKind(it, ItemKind.entries[rnd.nextInt(ItemKind.entries.size)]) }
                    3 -> e.addSibling(target, "sib ${rnd.nextInt(100)}", ItemKind.TASK)
                    4 -> e.addChild(target ?: doc.root, "child ${rnd.nextInt(100)}", ItemKind.FEATURE, rnd.nextBoolean())
                    5 -> target?.let { e.delete(it) }
                    6 -> target?.let { e.move(it, rnd.nextBoolean()) }
                    7 -> target?.let { e.indent(it) }
                    8 -> target?.let { e.outdent(it) }
                }
                reparsesIdentically(doc)
            }
        }
    }

    // ------------------------------------------------------------------ performance (NFR-3)

    @Test fun `parses 5000 lines quickly`() {
        val text = buildString {
            repeat(270) { i ->
                append("## Epic: E$i\n\nDescription line\n\n### Feature: F$i\n")
                repeat(14) { j -> append(if (j % 3 == 0) "- [ ] Task $j\n" else "  - [x] Sub $j\n") }
            }
        }
        assertTrue(text.lines().size >= 5000)
        SpecParser.parse(text) // warm-up
        val start = System.nanoTime()
        val doc = SpecParser.parse(text)
        val ms = (System.nanoTime() - start) / 1_000_000
        assertEquals(text, SpecSerializer.serialize(doc))
        assertTrue("took $ms ms", ms < 100)
        assertTrue(doc.allItems().first { it.isCheckbox }.style is ItemStyle.Checkbox)
    }

    @Test fun `heading titles drop trailing whitespace and still round-trip`() {
        val text = "## Epic: Billing \t \n#\t\n### Feature: Pay  \n"
        val doc = SpecParser.parse(text)
        assertEquals(listOf("Billing", "", "Pay"), doc.allItems().map { it.title }.toList())
        assertEquals(text, SpecSerializer.serialize(doc))
    }

    /** A hostile spec must not freeze the IDE: a long whitespace run inside a heading once made its regex quadratic. */
    @Test fun `pathological long lines parse in linear time`() {
        val heading = "# a" + " ".repeat(40_000) + "b" // ~9 s with the old regex
        val task = "- [ ] " + "Task: ".repeat(20_000) + " \t".repeat(20_000) + "x"
        val text = "$heading\n$task\n" + "  ".repeat(100_000) + "\n"
        val start = System.nanoTime()
        val doc = SpecParser.parse(text)
        val ms = (System.nanoTime() - start) / 1_000_000
        assertEquals(text, SpecSerializer.serialize(doc))
        assertTrue("took $ms ms", ms < 500)
    }
}
