/** The whole arrangement in a strip: click to play from a place, or drag what is in view along */
import { barsAndBeats } from "../../arrangement.ts"
import { clockTime } from "../../clock-time.ts"
import { hasBars } from "../../grid.ts"
import { EVENT_PLAYING } from "../../player.ts"
import {
	EVENT_ARRANGEMENT,
	EVENT_EDIT,
	EVENT_LEVELS,
	EVENT_PEAKS,
	EVENT_POSITION
} from "../../timeline.ts"
import { overviewPeaks } from "../../waveform.ts"
import type { TimelineContext } from "../context.ts"
import { make } from "../gadgets.ts"
import { EVENT_KEY_DOWN } from "../gui-events.ts"
import { EVENT_RANGE } from "../range.ts"
import { drawOverview } from "../render/overview.ts"
import type { Palette } from "../render/scene.ts"

/** Slices of the waveform */
const SLICES = 600
/** Milliseconds for many files that arrive together to be measured at once */
const MEASURE_AFTER = 150
const SLACK = 3

export interface Overview {
	element: HTMLElement
	redraw(): void
	/** Say where the playhead is */
	describe(): void
}

export function createOverview(context: TimelineContext, palette: () => Palette): Overview {
	const { timeline, range, signal } = context
	const canvas = make("canvas"),
		element = make("div", "at-overview", canvas)
	element.tabIndex = 0
	element.setAttribute("role", "slider")
	element.setAttribute("aria-label", "Position in the arrangement")
	element.setAttribute("aria-valuemin", "0")
	let levels: number[] = [],
		frame = 0,
		measuring: ReturnType<typeof setTimeout> | undefined

	function redraw(): void {
		frame ||= requestAnimationFrame(() => {
			frame = 0
			const { arrangement, loop, time } = context
			if (arrangement && element.clientWidth) {
				const part = (at: number) => at / (arrangement.duration || 1)
				drawOverview(canvas, {
					width: element.clientWidth,
					height: element.clientHeight,
					levels,
					played: part(time),
					loop: loop && [part(loop[0]), part(loop[1])],
					shown: [part(range.start), Math.min(1, part(range.end))],
					palette: palette()
				})
			}
		})
	}
	function measure(): void {
		clearTimeout(measuring)
		measuring = setTimeout(() => {
			const { arrangement } = context
			if (arrangement?.duration) {
				levels = overviewPeaks(arrangement, timeline.peaks, SLICES)
				redraw()
			}
		}, MEASURE_AFTER)
	}
	let shown = ""
	function describe(): void {
		const { arrangement, time } = context
		if (!arrangement) {
			return
		}
		const clock = `${clockTime(time)} of ${clockTime(arrangement.duration)}`
		const words = hasBars(arrangement)
			? `Bar ${barsAndBeats(arrangement, time)}, ${clock}`
			: clock
		if (words !== shown) {
			shown = words
			element.setAttribute("aria-valuemax", String(Math.round(arrangement.duration)))
			element.setAttribute("aria-valuenow", String(Math.round(time)))
			element.setAttribute("aria-valuetext", words)
		}
	}
	context.on(timeline, [EVENT_ARRANGEMENT], () => (levels = []))
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_EDIT, EVENT_LEVELS, EVENT_PEAKS], measure)
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_POSITION, EVENT_PLAYING], () => {
		describe()
		redraw()
	})
	context.on(range, [EVENT_RANGE], redraw)

	const timeAt = ({ clientX }: MouseEvent) => {
		const { left, width } = element.getBoundingClientRect()
		return ((clientX - left) / (width || 1)) * context.arrangement!.duration
	}
	let drag: { x: number; offset: number; moved: boolean } | undefined
	element.addEventListener(
		"pointerdown",
		(event) => {
			if (context.arrangement && !event.button) {
				const time = timeAt(event)
				const inside = time >= range.start && time <= range.end
				const offset = inside ? time - range.start : (range.end - range.start) / 2
				drag = { x: event.clientX, offset, moved: false }
				element.setPointerCapture(event.pointerId)
			}
		},
		{ signal }
	)
	element.addEventListener(
		"pointermove",
		(event) => {
			if (drag && (drag.moved || Math.abs(event.clientX - drag.x) > SLACK)) {
				drag.moved = true
				range.left = (timeAt(event) - drag.offset) * range.zoom
			}
		},
		{ signal }
	)
	element.addEventListener(
		"pointerup",
		(event) => {
			if (drag && !drag.moved) {
				const time = timeAt(event)
				context.seek(time)
				range.reveal(time)
			}
			drag = undefined
		},
		{ signal }
	)
	element.addEventListener("pointercancel", () => (drag = undefined), { signal })
	element.addEventListener(
		EVENT_KEY_DOWN,
		(event) => {
			const { arrangement, time } = context,
				{ bpm } = timeline
			if (!arrangement || !bpm) {
				return
			}
			const { numerator, denominator } = arrangement.meter
			const bar = (60 / bpm) * ((numerator * 4) / denominator)
			const places: Record<string, number> = {
				ArrowLeft: time - bar,
				ArrowDown: time - bar,
				ArrowRight: time + bar,
				ArrowUp: time + bar,
				PageDown: time - bar * 8,
				PageUp: time + bar * 8,
				Home: 0,
				End: arrangement.duration
			}
			if (event.key in places) {
				event.preventDefault()
				event.stopPropagation()
				context.seek(places[event.key])
				range.reveal(context.time)
			}
		},
		{ signal }
	)
	signal.addEventListener("abort", () => {
		cancelAnimationFrame(frame)
		clearTimeout(measuring)
	})
	measure()
	describe()
	return { element, redraw, describe }
}
