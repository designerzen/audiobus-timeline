/** Playing, the place it has reached, and what it repeats and follows */
import { barsAndBeats } from "../../arrangement.ts"
import { clockTime } from "../../clock-time.ts"
import { hasBars } from "../../grid.ts"
import { EVENT_STATUS } from "../../output-timeline.ts"
import { EVENT_PLAYING } from "../../player.ts"
import { EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS, EVENT_POSITION } from "../../timeline.ts"
import type { TimelineContext } from "../context.ts"
import { createButton, createSelect, createSwitch, make } from "../gadgets.ts"

export interface Transport {
	element: HTMLElement
	/** Show where it is */
	describe(): void
}

export function createTransport(context: TimelineContext): Transport {
	const { device, timeline, editing, range, signal } = context
	const play = createButton("Play", () => device.toggle(), signal, "at-button at-main")
	const start = createButton(
		"To start",
		() => {
			context.seek(0)
			range.reveal(0)
		},
		signal,
		"at-button"
	)
	const place = make("span", "at-place")
	const loop = createSwitch("Loop", !!timeline.loop, (on) => device.repeat(on))
	loop.element.title =
		"Repeat the section being heard, or everything if there is none. Drag along the ruler to choose what repeats."
	const follow = createSwitch("Follow tempo", device.follow, (on) => {
		device.follow = on
	})
	follow.element.title =
		"On, loops stretch to the transport's tempo. Off, the project keeps its own."
	const exact = createSwitch("Play exact recording", timeline.heard === "recording", (on) => {
		timeline.heard = on ? "recording" : "stems"
		editing.commit("Recording or stems")
	})
	exact.element.title = "Off, the mix is rebuilt from its records' stems, which can be remixed"
	const sections = make("div")

	let listed: unknown
	function drawSections(): void {
		const list = context.arrangement?.sections ?? []
		if (list === listed) {
			return
		}
		listed = list
		sections.hidden = !list.length
		sections.replaceChildren()
		if (list.length) {
			const names = list.map(({ name }, index) => ({
				name: name || "Marker",
				value: String(index)
			}))
			const jump = createSelect("Section", names, "0", (value) => {
				const section = context.arrangement?.sections[Number(value)]
				if (section) {
					context.seek(section.start)
					range.reveal(section.start)
				}
			})
			sections.append(jump.element)
		}
	}
	function describe(): void {
		const { arrangement, time } = context
		if (arrangement) {
			const clock = `${clockTime(time)} / ${clockTime(arrangement.duration)}`
			const words = hasBars(arrangement)
				? `${barsAndBeats(arrangement, time)} · ${clock}`
				: clock
			if (place.textContent !== words) {
				place.textContent = words
			}
		}
	}
	function update(): void {
		play.textContent = timeline.playing ? "Pause" : "Play"
		follow.element.hidden = !device.canFollow
		follow.set(device.follow)
		exact.element.hidden = !timeline.heard
		exact.set(timeline.heard === "recording")
		loop.set(!!timeline.loop)
		drawSections()
		describe()
	}
	context.on(
		timeline,
		[EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS, EVENT_POSITION, EVENT_PLAYING],
		update
	)
	context.on(device, [EVENT_STATUS], update)
	update()
	return {
		element: make(
			"div",
			"at-bar at-transport",
			play,
			start,
			place,
			loop.element,
			follow.element,
			exact.element,
			sections
		),
		describe
	}
}
