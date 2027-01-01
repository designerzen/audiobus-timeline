/** Every track's channel side by side, to see and change how the whole mix is set up */
import { sounding } from "../../arrangement.ts"
import { EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS } from "../../timeline.ts"
import { trackColor } from "../../track-colors.ts"
import type { TimelineContext } from "../context.ts"
import { createButton, createToggle, make } from "../gadgets.ts"
import { createLevels } from "../levels.ts"
import type { Meters } from "../meters.ts"

interface Channel {
	element: HTMLElement
	update(): void
}

export function createMixer(context: TimelineContext, meters: Meters): HTMLDetailsElement {
	const { timeline, editing, signal } = context
	const strips = make("div", "at-channels"),
		reset = createButton(
			"Reset levels",
			() => {
				timeline.resetLevels()
				editing.commit("Reset levels")
			},
			signal,
			"at-button"
		)
	const details = make("details", "at-mixer", make("summary", "", "Mixer"), strips, reset)
	let channels: Channel[] = [],
		drawn = ""

	function createChannel(index: number): Channel {
		const { name, group, mute, solo } = context.arrangement!.tracks[index]
		const levels = createLevels(context, index)
		const toggle = (key: "mute" | "solo", word: string, on: boolean) =>
			createToggle(
				word,
				on,
				(next) => {
					timeline.setTrack(index, { [key]: next })
					editing.commit(word)
				},
				`${word} ${name}`
			)
		const muted = toggle("mute", "Mute", mute),
			soloed = toggle("solo", "Solo", solo)
		const element = make(
			"section",
			"at-channel",
			make("h4", "at-heading", [group, name].filter(Boolean).join(" · ")),
			meters.create(index),
			...levels.elements,
			make("div", "at-bar", muted.element, soloed.element)
		)
		element.style.setProperty("--color", trackColor(index))
		return {
			element,
			update() {
				const { arrangement } = context
				const track = arrangement?.tracks[index]
				if (track) {
					element.toggleAttribute("data-silent", !sounding(track, arrangement!))
					levels.update()
					muted.set(track.mute)
					soloed.set(track.solo)
				}
			}
		}
	}
	/** Made only once it is opened, as a large project has hundreds of controls here */
	function update(): void {
		const { arrangement } = context
		if (!details.open || !arrangement) {
			return
		}
		const rows = arrangement.tracks.flatMap(({ recording, id, name }, index) =>
			recording ? [] : [{ id, name, index }]
		)
		const key = JSON.stringify(rows)
		if (key !== drawn) {
			drawn = key
			channels = rows.map(({ index }) => createChannel(index))
			strips.replaceChildren(...channels.map(({ element }) => element))
		}
		for (const channel of channels) {
			channel.update()
		}
	}
	details.addEventListener("toggle", update, { signal })
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS], update)
	return details
}
