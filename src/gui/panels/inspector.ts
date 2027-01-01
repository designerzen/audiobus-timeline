/** Exact values for whatever is selected: clips, automation points, or else a track. Everything a
 * drag can do to them can be done here without one.
 */
import type { ArrangementClip, ArrangementPoint } from "../../arrangement.ts"
import { changePoints, type Lane } from "../../editing/automation.ts"
import {
	canReverse,
	changeClips,
	fadeClips,
	reverseClips,
	type ClipSet
} from "../../editing/clips.ts"
import type { Edit } from "../../editing/edit.ts"
import { EVENT_SELECTION } from "../../editing/editing.ts"
import { renameTrack } from "../../editing/tracks.ts"
import { EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS } from "../../timeline.ts"
import { count, type TimelineCommands } from "../commands.ts"
import type { TimelineContext } from "../context.ts"
import {
	createButton,
	createInput,
	createSelect,
	createSlider,
	createSwitch,
	make
} from "../gadgets.ts"
import { createLevels, DECIBELS, fromDecibels, toDecibels } from "../levels.ts"

const CURVES = [
	{ name: "Straight", value: "1" },
	{ name: "Fast start", value: "2" },
	{ name: "Slow start", value: "-2" },
	{ name: "Smooth", value: "4" }
]
const FADES = [
	...CURVES,
	{ name: "Faster start", value: "3" },
	{ name: "Slower start", value: "-3" }
]
const SHAPES = [...CURVES, { name: "Hold", value: "0" }]
/** Seconds. Longer fades can be drawn with the handles. */
const LONGEST_FADE = 30

interface Panel {
	title: string
	elements: HTMLElement[]
	/** Show the values as they are now */
	update(): void
}

export function createInspector(context: TimelineContext, commands: TimelineCommands): HTMLElement {
	const { editing, timeline, signal } = context
	const title = make("h4", "at-heading"),
		body = make("div", "at-fields")
	const element = make("section", "at-inspector", title, body)
	element.setAttribute("aria-label", "Selection")

	function clipPanel(first: () => ArrangementClip | undefined, size: number): Panel {
		const preview = (make: (clips: ClipSet) => Edit) =>
			editing.preview(make(editing.selection.clips))
		const clip = first()!,
			arrangement = context.arrangement!
		const sign = () => (first()!.gain < 0 ? -1 : 1)
		const gain = createSlider({
			label: "Clip gain",
			value: toDecibels(Math.abs(clip.gain)),
			...DECIBELS,
			onInput: (level) =>
				preview((clips) =>
					changeClips(context.arrangement!, clips, { gain: fromDecibels(level) * sign() })
				),
			onCommit: () => editing.commit("Clip gain")
		})
		const pitch = createSlider({
			label: "Pitch",
			value: clip.pitch,
			min: -24,
			max: 24,
			step: 1,
			unit: "st",
			onInput: (value) =>
				preview((clips) => changeClips(context.arrangement!, clips, { pitch: value })),
			onCommit: () => editing.commit("Pitch")
		})
		const fade = (edge: "start" | "end", label: string, seconds: number) =>
			createSlider({
				label,
				value: Math.min(LONGEST_FADE, seconds),
				min: 0,
				max: LONGEST_FADE,
				step: 0.01,
				unit: "s",
				onInput: (value) =>
					preview((clips) => fadeClips(context.arrangement!, clips, edge, value)),
				onCommit: () => editing.commit("Fade")
			})
		const fadeIn = fade("start", "Fade in", clip.fadeIn),
			fadeOut = fade("end", "Fade out", clip.fadeOut)
		const curve = (key: "curveIn" | "curveOut", label: string) =>
			createSelect(label, FADES, String(clip[key] || 1), (value) => {
				if (Number(value) !== (first()?.[key] || 1)) {
					const change = { [key]: Number(value) }
					preview((clips) => changeClips(context.arrangement!, clips, change))
					editing.commit("Fade curve")
				}
			})
		const curveIn = curve("curveIn", "Fade in curve"),
			curveOut = curve("curveOut", "Fade out curve")
		const reverse = createSwitch("Reverse", clip.reversed, () => {
			preview((clips) => reverseClips(context.arrangement!, clips))
			editing.commit("Reverse")
		})
		reverse.element.hidden = !canReverse(clip, arrangement)
		return {
			title: size > 1 ? count(size, "clip") : arrangement.media[clip.media].name,
			elements: [gain, pitch, fadeIn, fadeOut, curveIn, curveOut, reverse].map(
				(control) => control.element
			),
			update() {
				const now = first()
				if (now) {
					gain.set(toDecibels(Math.abs(now.gain)))
					pitch.set(now.pitch)
					fadeIn.set(Math.min(LONGEST_FADE, now.fadeIn))
					fadeOut.set(Math.min(LONGEST_FADE, now.fadeOut))
					curveIn.set(String(now.curveIn || 1))
					curveOut.set(String(now.curveOut || 1))
					reverse.set(now.reversed)
				}
			}
		}
	}

	function pointPanel(
		{ track, parameter }: Lane,
		first: () => ArrangementPoint | undefined,
		size: number
	): Panel {
		const lane = { track, parameter }
		const change = (value: Partial<Pick<ArrangementPoint, "value" | "curve">>) =>
			editing.preview(
				changePoints(context.arrangement!, lane, editing.selection.points, value)
			)
		const heightOf = () => Math.round(parameter.toUnit(first()!.value) * 1000) / 10
		const words = make("p", "at-about")
		const value = createSlider({
			label: `${parameter.name} (height in lane)`,
			value: heightOf(),
			min: 0,
			max: 100,
			step: 0.1,
			unit: "%",
			onInput: (height) => change({ value: parameter.fromUnit(height / 100) }),
			onCommit: () => editing.commit("Automation")
		})
		const curve = createSelect(
			"Curve to next point",
			SHAPES,
			String(first()!.curve),
			(kind) => {
				if (Number(kind) !== first()?.curve) {
					change({ curve: Number(kind) })
					editing.commit("Curve")
				}
			}
		)
		const update = () => {
			const now = first()
			if (now) {
				words.textContent = `${parameter.format(now.value)} at ${commands.describe(now.time)}`
				value.set(heightOf())
				curve.set(String(now.curve))
			}
		}
		const name = context.arrangement!.tracks[track].name
		return {
			title: `${name}: ${size > 1 ? count(size, "point") : parameter.name}`,
			elements: [words, value.element, curve.element],
			update
		}
	}

	function trackPanel(index: number): Panel {
		const { name, recording } = context.arrangement!.tracks[index]
		const button = (label: string, run: () => void) =>
			createButton(label, run, signal, "at-button")
		const actions = make(
			"div",
			"at-bar",
			button("Add track", () => commands.addTrack())
		)
		if (recording) {
			return { title: name, elements: [actions], update() {} }
		}
		actions.append(button("Delete track", () => commands.removeTrack()))
		const title = createInput("Track name", name, (value) => {
			const words = value.trim()
			if (words && words !== context.arrangement!.tracks[index]?.name) {
				editing.run("Rename track", renameTrack(context.arrangement!, index, words))
			}
		})
		const levels = createLevels(context, index, "Track")
		return {
			title: name,
			elements: [title, ...levels.elements, actions],
			update: levels.update
		}
	}

	let panel: Panel | undefined,
		drawn = ""
	function update(): void {
		const { arrangement } = context,
			{ clips, points, lane, track } = editing.selection
		if (!arrangement?.tracks.length) {
			drawn = ""
			body.replaceChildren()
			title.textContent = ""
			return
		}
		const [clip] = clips
		// Values change with every step of a drag, but the controls only with what they are for
		const key = clip
			? `clips ${clips.size} ${clip.media} ${canReverse(clip, arrangement)}`
			: points.size && lane
				? `points ${points.size} ${lane.track} ${lane.parameter.id}`
				: `track ${arrangement.tracks[track].id} ${arrangement.tracks[track].name} ${track}`
		if (key !== drawn) {
			drawn = key
			panel = clip
				? clipPanel(() => [...editing.selection.clips][0], clips.size)
				: points.size && lane
					? pointPanel(lane, () => [...editing.selection.points][0], points.size)
					: trackPanel(track)
			title.textContent = panel.title
			body.replaceChildren(...panel.elements)
		}
		panel?.update()
	}
	context.on(editing, [EVENT_SELECTION], update)
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS], update)
	update()
	return element
}
