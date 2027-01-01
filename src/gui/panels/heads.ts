/** The names and switches beside the lanes, one for each row */
import { sounding } from "../../arrangement.ts"
import { EVENT_SELECTION } from "../../editing/editing.ts"
import { EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS } from "../../timeline.ts"
import { trackColor } from "../../track-colors.ts"
import type { TimelineContext } from "../context.ts"
import { createToggle, make, type BooleanControl } from "../gadgets.ts"
import { EVENT_CLICK } from "../gui-events.ts"
import { EVENT_LAYOUT, type Row } from "../layout.ts"
import type { Meters } from "../meters.ts"

type Switch = "mute" | "solo" | "automation"
interface Head {
	element: HTMLElement
	track?: number
	button?: HTMLButtonElement
	switches: Partial<Record<Switch, BooleanControl>>
}

export function createHeads(context: TimelineContext, meters: Meters): HTMLElement {
	const { timeline, editing, layout, signal } = context
	const list = make("ul", "at-heads")
	list.setAttribute("aria-label", "Tracks")
	let heads: Head[] = [],
		drawn = ""

	function createTrack(index: number): Head {
		const track = context.arrangement!.tracks[index]
		const button = make("button", "at-name", make("b", "", track.name))
		button.type = "button"
		button.title = [track.group, track.name].filter(Boolean).join(" · ")
		if (track.group) {
			button.append(make("small", "", track.group))
		}
		button.addEventListener(EVENT_CLICK, () => editing.select({ track: index }), { signal })
		const head: Head = {
			element: make("li", "at-head", button),
			track: index,
			button,
			switches: {}
		}
		if (!track.recording) {
			const level = (key: "mute" | "solo", word: string) =>
				createToggle(
					word[0],
					track[key],
					(on) => {
						timeline.setTrack(index, { [key]: on })
						editing.commit(word)
					},
					`${word} ${track.name}`
				)
			head.switches = {
				mute: level("mute", "Mute"),
				solo: level("solo", "Solo"),
				automation: createToggle(
					"A",
					layout.isOpen(index),
					(on) => layout.toggle(index, on),
					`Show ${track.name} automation`
				)
			}
			head.element.append(...Object.values(head.switches).map((control) => control.element))
		}
		head.element.append(meters.create(index))
		return head
	}
	function createHead(row: Row): Head {
		if (row.kind === "track") {
			return createTrack(row.track)
		}
		const name = row.kind === "automation" ? row.parameter.name : row.name
		const element = make("li", "at-head at-lane-head", make("span", "", name))
		const track = row.kind === "automation" ? row.track : undefined
		return { element, track, switches: {} }
	}
	/** Only what rows there are needs new elements, so that a switch in use keeps its focus */
	function build(): void {
		const { arrangement } = context
		const key = JSON.stringify(
			layout.rows.map((row) =>
				row.kind === "track"
					? [arrangement!.tracks[row.track].id, arrangement!.tracks[row.track].name]
					: row.kind === "automation"
						? [row.track, row.parameter.id]
						: row.kind
			)
		)
		if (key !== drawn) {
			drawn = key
			const focused = list.contains(document.activeElement)
				? document.activeElement?.getAttribute("aria-label")
				: undefined
			heads = layout.rows.map(createHead)
			list.replaceChildren(...heads.map(({ element }) => element))
			if (focused) {
				const again = [...list.querySelectorAll<HTMLElement>("[aria-label]")]
				again.find((element) => element.getAttribute("aria-label") === focused)?.focus()
			}
		}
		for (const [index, { element, track }] of heads.entries()) {
			element.style.blockSize = `${layout.rows[index].height}px`
			if (track !== undefined) {
				element.style.setProperty("--color", trackColor(track))
			}
		}
		update()
	}
	function update(): void {
		const { arrangement } = context
		for (const { element, track: index, button, switches } of heads) {
			const track = index === undefined ? undefined : arrangement?.tracks[index]
			if (!track || index === undefined) {
				continue
			}
			const selected = index === editing.selection.track
			element.toggleAttribute("data-silent", !sounding(track, arrangement!))
			element.toggleAttribute("data-selected", selected)
			button?.setAttribute("aria-pressed", String(selected))
			switches.mute?.set(track.mute)
			switches.solo?.set(track.solo)
			switches.automation?.set(layout.isOpen(index))
		}
	}
	context.on(layout, [EVENT_LAYOUT], build)
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS], update)
	context.on(editing, [EVENT_SELECTION], update)
	return list
}
