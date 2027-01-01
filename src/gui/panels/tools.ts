/** Editing and zooming */
import { EVENT_HISTORY, EVENT_SELECTION } from "../../editing/editing.ts"
import { GRID_UNITS } from "../../grid.ts"
import type { TimelineCommands } from "../commands.ts"
import type { TimelineContext } from "../context.ts"
import { createButton, createSelect, createSwitch, make } from "../gadgets.ts"

const ZOOM_STEP = 1.6
const HEIGHT_STEP = 1.3

export function createTools(
	context: TimelineContext,
	commands: TimelineCommands,
	redraw: () => void
): HTMLElement {
	const { editing, range, layout, snapping, signal } = context
	const button = (label: string, run: () => void, name = "", title = "") => {
		const made = createButton(label, run, signal, "at-button")
		if (name) {
			made.setAttribute("aria-label", name)
		}
		made.title = title || name
		return made
	}
	const undo = button("Undo", () => commands.undo()),
		redo = button("Redo", () => commands.redo())
	const split = button("Split", () => commands.split(), "", "Cut clips at the playhead (S)"),
		duplicate = button("Duplicate", () => commands.duplicate(), "", "Ctrl+D"),
		remove = button("Delete", () => commands.remove(), "", "Delete clips or points (Delete)")
	const marker = button("Marker", () => commands.toggleMarker(), "", "Add or remove one (M)")
	const snap = createSelect(
		"Snap",
		GRID_UNITS.map(({ name, unit }) => ({ name, value: String(unit) })),
		String(snapping.unit),
		(value) => {
			snapping.unit = GRID_UNITS.find(({ unit }) => String(unit) === value)!.unit
			redraw()
		}
	)
	const crossfades = createSwitch("Auto crossfade", editing.crossfades, (on) => {
		editing.crossfades = on
	})
	crossfades.element.title = "Fade clips into each other where moving or trimming overlaps them"
	const automation = createSwitch("Automation", false, (on) => layout.toggleAll(on))
	automation.element.title = "Show every track's automation"
	const zoom = make(
		"div",
		"at-bar at-zoom",
		button("−", () => range.scale(1 / ZOOM_STEP), "Zoom out"),
		button("+", () => range.scale(ZOOM_STEP), "Zoom in"),
		button("Fit", () => range.fit(), "", "See the whole arrangement"),
		button("Shorter", () => (layout.trackHeight /= HEIGHT_STEP), "Shorter tracks"),
		button("Taller", () => (layout.trackHeight *= HEIGHT_STEP), "Taller tracks")
	)
	zoom.setAttribute("role", "group")
	zoom.setAttribute("aria-label", "Zoom")

	function update(): void {
		const { undoes, redoes, selection } = editing
		for (const [control, word, label] of [
			[undo, "Undo", undoes],
			[redo, "Redo", redoes]
		] as const) {
			control.disabled = !label
			control.title = label ? `${word}: ${label}` : word
		}
		duplicate.disabled = !selection.clips.size
		remove.disabled = !selection.clips.size && !selection.points.size
	}
	context.on(editing, [EVENT_HISTORY, EVENT_SELECTION], update)
	update()
	const element = make(
		"div",
		"at-bar at-tools",
		undo,
		redo,
		split,
		duplicate,
		remove,
		marker,
		snap.element,
		crossfades.element,
		automation.element,
		zoom
	)
	element.setAttribute("role", "group")
	element.setAttribute("aria-label", "Editing")
	return element
}
