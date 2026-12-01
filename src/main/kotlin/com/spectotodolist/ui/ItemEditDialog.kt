package com.spectotodolist.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.ComboBox
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.ValidationInfo
import com.intellij.ui.SimpleListCellRenderer
import com.intellij.ui.components.JBRadioButton
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.FormBuilder
import com.spectotodolist.model.ItemKind
import javax.swing.ButtonGroup
import javax.swing.JComponent
import javax.swing.JPanel
import java.awt.FlowLayout

/**
 * Dialog for adding or editing an item: title, kind and — when adding a child under a heading — whether the new
 * item is a sub-heading or a task-list line (FR-17..FR-19).
 */
class ItemEditDialog(
    project: Project,
    dialogTitle: String,
    initialTitle: String = "",
    initialKind: ItemKind = ItemKind.TASK,
    /** Offer the heading / task-list choice; null hides it. */
    initialAsHeading: Boolean? = null,
    /** Whether SECTION is a valid kind (headings only). */
    private val allowSection: Boolean = true,
) : DialogWrapper(project) {

    private val titleField = JBTextField(initialTitle, 40)
    private val kindCombo = ComboBox(kinds(initialAsHeading ?: allowSection)).apply {
        renderer = object : SimpleListCellRenderer<ItemKind>() {
            override fun customize(list: javax.swing.JList<out ItemKind>, value: ItemKind?, index: Int, selected: Boolean, hasFocus: Boolean) {
                text = value?.displayName ?: ""
            }
        }
        selectedItem = initialKind
    }
    private val headingRadio = JBRadioButton("Heading (group)")
    private val checkboxRadio = JBRadioButton("Task-list item (checkbox)")
    private val showStyleChoice = initialAsHeading != null

    val itemTitle: String get() = titleField.text.trim()
    val kind: ItemKind get() = kindCombo.selectedItem as ItemKind
    val asHeading: Boolean get() = headingRadio.isSelected

    init {
        title = dialogTitle
        ButtonGroup().apply { add(headingRadio); add(checkboxRadio) }
        if (initialAsHeading == true) headingRadio.isSelected = true else checkboxRadio.isSelected = true
        val onStyleChange = {
            val current = kind
            kindCombo.model = javax.swing.DefaultComboBoxModel(kinds(headingRadio.isSelected))
            kindCombo.selectedItem = if (!headingRadio.isSelected && current == ItemKind.SECTION) ItemKind.TASK else current
        }
        headingRadio.addActionListener { onStyleChange() }
        checkboxRadio.addActionListener { onStyleChange() }
        init()
    }

    private fun kinds(withSection: Boolean) =
        ItemKind.entries.filter { withSection || it != ItemKind.SECTION }.toTypedArray()

    override fun createCenterPanel(): JComponent {
        val builder = FormBuilder.createFormBuilder()
            .addLabeledComponent("Title:", titleField)
            .addLabeledComponent("Kind:", kindCombo)
        if (showStyleChoice) {
            val styles = JPanel(FlowLayout(FlowLayout.LEFT, 0, 0)).apply { add(checkboxRadio); add(headingRadio) }
            builder.addLabeledComponent("Create as:", styles)
        }
        return builder.panel
    }

    override fun getPreferredFocusedComponent(): JComponent = titleField

    override fun doValidate(): ValidationInfo? =
        if (itemTitle.isEmpty()) ValidationInfo("Title must not be empty", titleField) else null
}
