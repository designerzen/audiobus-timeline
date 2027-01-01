/** The lanes: a ruler, clips and automation, drawn on a canvas that stays put while its box scrolls */
import type { ArrangementPoint } from "../../arrangement.ts"
import { addPoint, changePoints, removePoints } from "../../editing/automation.ts"
import { changeClips } from "../../editing/clips.ts"
import { EVENT_SELECTION } from "../../editing/editing.ts"
import { EVENT_PLAYING } from "../../player.ts"
import {
	EVENT_ARRANGEMENT,
	EVENT_AUDIO,
	EVENT_EDIT,
	EVENT_LEVELS,
	EVENT_PEAKS,
	EVENT_POSITION
} from "../../timeline.ts"
import { TimelineCapturing, yToUnit, type Target } from "../capturing.ts"
import { installKeys, type TimelineCommands } from "../commands.ts"
import type { TimelineContext } from "../context.ts"
import { make } from "../gadgets.ts"
import { EVENT_DOUBLE_CLICK, EVENT_SCROLL, EVENT_WHEEL } from "../gui-events.ts"
import { EVENT_LAYOUT } from "../layout.ts"
import {
	ClipFadeModifier,
	ClipMoveModifier,
	ClipSlipModifier,
	ClipTrimModifier
} from "../modifiers/clips.ts"
import { LoopModifier } from "../modifiers/loop.ts"
import type { Modifier, Pointer } from "../modifiers/modifier.ts"
import { PointMoveModifier } from "../modifiers/points.ts"
import { MarqueeModifier } from "../modifiers/select.ts"
import { installDragging } from "../pointer.ts"
import { EVENT_RANGE } from "../range.ts"
import { LOOP_TOP, SECTIONS } from "../render/ruler.ts"
import { fitCanvas, type Palette, type Scene } from "../render/scene.ts"
import { drawTimeline } from "../render/timeline.ts"

/** Pixels around the ends of the loop that take hold of them */
const LOOP_GRIP = 6
/** Shapes that double-clicking a fade goes through */
const FADE_CURVES = [1, 2, 4, -2]
/** Shapes that Alt and a click give a line between two points */
const LINE_CURVES = [1, 2, 4, -2, 0]
const after = (list: number[], value: number) => list[(list.indexOf(value) + 1) % list.length]

export interface Lanes {
	element: HTMLElement
	redraw(): void
	/** The time and row under a place on the screen, for what is dropped there */
	locate(event: MouseEvent): { time: number; track?: number } | undefined
}

export function createLanes(
	context: TimelineContext,
	commands: TimelineCommands,
	heads: HTMLElement,
	palette: () => Palette
): Lanes {
	const { timeline, editing, range, layout, snapping, signal } = context
	const corner = make("div", "at-corner"),
		canvas = make("canvas", "at-view"),
		playhead = make("div", "at-playhead"),
		side = make("div", "at-side", heads)
	const space = make("div", "at-space", corner, side, canvas, playhead),
		scroller = make("div", "at-scroll", space)
	scroller.tabIndex = 0
	scroller.setAttribute("role", "region")
	scroller.setAttribute("aria-label", "Tracks and clips")
	canvas.setAttribute("aria-hidden", "true")

	const capturing = new TimelineCapturing(range, layout, () => context.arrangement)
	let marquee: Scene["marquee"],
		target: Target | undefined,
		choosing: [number, number] | undefined,
		frame = 0
	const headWidth = () => corner.offsetWidth
	const rulerHeight = () => corner.offsetHeight

	// Drawing

	function redraw(): void {
		frame ||= requestAnimationFrame(() => {
			frame = 0
			draw()
		})
	}
	function draw(): void {
		const { arrangement } = context
		const { clientWidth: width, clientHeight: height } = scroller
		if (!arrangement || !width) {
			return
		}
		const paint = fitCanvas(canvas, width, height)
		if (paint) {
			drawTimeline({
				paint,
				width,
				height,
				head: headWidth(),
				ruler: rulerHeight(),
				top: scroller.scrollTop,
				range,
				layout,
				arrangement,
				peaks: timeline.peaks,
				has: (media) => timeline.has(media),
				selection: editing.selection,
				target,
				grid: snapping.grid(),
				loop: choosing ?? context.loop,
				marquee,
				palette: palette()
			})
		}
		drawPlayhead()
	}
	function drawPlayhead(): void {
		const x = range.toX(context.time)
		playhead.hidden = x < 0
		playhead.style.transform = `translateX(${headWidth() + x + range.left}px)`
	}
	/** Size what scrolls, and scroll it to where the range is */
	function place(): void {
		space.style.inlineSize = `${headWidth() + range.size}px`
		space.style.blockSize = `${rulerHeight() + layout.height}px`
		if (Math.abs(scroller.scrollLeft - range.left) >= 1) {
			scroller.scrollLeft = range.left
		}
		redraw()
	}
	function measure(): void {
		const { arrangement } = context
		if (arrangement && scroller.clientWidth) {
			range.resize(scroller.clientWidth - headWidth(), arrangement.duration)
			place()
		}
	}
	context.on(range, [EVENT_RANGE], place)
	context.on(layout, [EVENT_LAYOUT], place)
	/** Scroll to the chosen track once it is another one, as by the arrow keys */
	let chosen = 0
	function revealTrack(): void {
		const { track } = editing.selection,
			row = layout.rowOf(track)
		if (track === chosen || !row) {
			return
		}
		chosen = track
		const room = scroller.clientHeight - rulerHeight()
		const { scrollTop } = scroller
		if (row.y < scrollTop) {
			scroller.scrollTop = row.y
		} else if (row.y + row.height > scrollTop + room) {
			scroller.scrollTop = row.y + row.height - room
		}
	}
	context.on(editing, [EVENT_SELECTION], () => {
		if (!dragging.active) {
			revealTrack()
		}
		redraw()
	})
	context.on(
		timeline,
		[EVENT_LEVELS, EVENT_AUDIO, EVENT_PEAKS, EVENT_POSITION, EVENT_PLAYING],
		redraw
	)
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_EDIT], () => {
		layout.update(context.arrangement)
		target = undefined
		// Changing the length mid-drag would move everything under the pointer
		if (!dragging.active || !range.fitted) {
			measure()
		}
		redraw()
	})
	scroller.addEventListener(
		EVENT_SCROLL,
		() => {
			if (Math.abs(scroller.scrollLeft - range.left) >= 1) {
				range.left = scroller.scrollLeft
			}
			redraw()
		},
		{ signal, passive: true }
	)

	// Pointing

	/** Pixels into the box, which a host may show at another scale */
	function across({ clientX, clientY }: { clientX: number; clientY: number }) {
		const { left, top, width } = scroller.getBoundingClientRect()
		const scale = scroller.offsetWidth / (width || 1)
		return { x: (clientX - left) * scale - headWidth(), y: (clientY - top) * scale }
	}
	function pointerOf(event: MouseEvent): Pointer {
		const { x, y } = across(event)
		return {
			x,
			y: y - rulerHeight() + scroller.scrollTop,
			time: range.toTime(x),
			shift: event.shiftKey,
			command: event.ctrlKey || event.metaKey,
			alt: event.altKey
		}
	}
	/** Which end of the loop is there, if the pointer is on its strip */
	function loopEdgeAt(x: number, y: number): number | undefined {
		const { loop } = context
		const near = loop?.findIndex((edge) => Math.abs(range.toX(edge) - x) <= LOOP_GRIP) ?? -1
		return y >= SECTIONS && near >= 0 ? near : undefined
	}
	const showLoop = (loop: [number, number] | undefined) => {
		choosing = loop
		redraw()
	}
	const showMarquee = (box: Scene["marquee"]) => {
		marquee = box
		redraw()
	}
	function pressRuler(pointer: Pointer, y: number) {
		const { loop } = context
		const edge = loopEdgeAt(pointer.x, y)
		const anchor =
			loop && edge !== undefined
				? loop[1 - edge]
				: Math.max(0, pointer.shift ? pointer.time : snapping.snap(pointer.time))
		return {
			begin: () => new LoopModifier(context, anchor, showLoop),
			click() {
				if (edge === undefined) {
					context.seek(pointer.time)
				}
			}
		}
	}
	function pressClip(held: Extract<Target, { type: "clip" }>, pointer: Pointer) {
		const { clip, part, row } = held
		const { clips } = editing.selection
		const already = clips.has(clip)
		if (!already) {
			const others = pointer.command || pointer.shift ? clips : []
			editing.select({ track: row.track, clips: new Set([...others, clip]) })
		}
		const begin = (): Modifier => {
			switch (part) {
				case "start":
				case "end":
					return new ClipTrimModifier(context, clip, pointer, part)
				case "fade-in":
					return new ClipFadeModifier(context, clip, pointer, "start")
				case "fade-out":
					return new ClipFadeModifier(context, clip, pointer, "end")
				default:
					return pointer.alt
						? new ClipSlipModifier(context, clip, pointer)
						: new ClipMoveModifier(context, clip, pointer)
			}
		}
		const click = () => {
			if (already) {
				// A click on one of several chooses it alone, or takes it out of them
				const rest = new Set(clips)
				rest.delete(clip)
				const some = pointer.command || pointer.shift ? rest : new Set([clip])
				editing.select({ track: row.track, clips: some })
			}
		}
		return { begin, click }
	}
	function pressPoints(held: Extract<Target, { type: "point" | "line" }>, pointer: Pointer) {
		const { row } = held
		const own: ArrangementPoint[] = held.type === "point" ? [held.point] : held.between
		const { lane, points } = editing.selection
		const same = lane?.track === row.track && lane.parameter === row.parameter
		const already = same && own.every((point) => points.has(point))
		if (!already) {
			const others = same && (pointer.command || pointer.shift) ? points : []
			editing.select({ track: row.track, lane: row, points: new Set([...others, ...own]) })
		}
		return {
			begin: () =>
				new PointMoveModifier(
					context,
					row,
					pointer,
					held.type === "point" ? held.point : undefined
				),
			click() {
				if (held.type === "line" && pointer.alt) {
					const [first] = held.between
					editing.run(
						"Curve",
						changePoints(context.arrangement!, row, new Set([first]), {
							curve: after(LINE_CURVES, first.curve)
						})
					)
				}
			}
		}
	}
	function press(event: PointerEvent) {
		const { x, y } = across(event),
			pointer = pointerOf(event)
		if (!context.arrangement || x < 0) {
			return undefined
		}
		if (y < rulerHeight()) {
			return pressRuler(pointer, y)
		}
		const held = capturing.capture(pointer.x, pointer.y)
		if (held.type === "clip") {
			return pressClip(held, pointer)
		}
		if (held.type !== "empty") {
			return pressPoints(held, pointer)
		}
		const { row } = held
		const lane = row?.kind === "automation" ? row : undefined
		return {
			begin: () => new MarqueeModifier(context, pointer, lane, showMarquee),
			click() {
				editing.select(row && "track" in row ? { track: row.track } : {})
				context.seek(pointer.time)
			}
		}
	}
	const dragging = installDragging(canvas, scroller, {
		press,
		pointerOf,
		signal,
		/** On a touch screen a drag scrolls, unless it is of something already chosen */
		holds(touch) {
			const { x, y } = across(touch)
			if (y < rulerHeight()) {
				return loopEdgeAt(x, y) !== undefined
			}
			const held = capturing.capture(x, y - rulerHeight() + scroller.scrollTop)
			const { clips } = editing.selection
			return (held.type === "clip" && clips.has(held.clip)) || held.type === "point"
		},
		/** Keep up with a drag past the edge */
		scroll(event) {
			const { x, y } = across(event)
			const beyond = (at: number, from: number, to: number) =>
				at < from ? at - from : at > to ? at - to : 0
			const right = beyond(x, 0, range.width),
				down = beyond(y, rulerHeight(), scroller.clientHeight)
			range.left += Math.max(-24, Math.min(24, right / 4))
			scroller.scrollTop += Math.max(-16, Math.min(16, down / 4))
			return right !== 0 || down !== 0
		},
		scale: (factor, at) => range.scale(factor, across(at).x)
	})
	canvas.addEventListener(
		"pointermove",
		(event) => {
			if (dragging.active || event.pointerType === "touch") {
				return
			}
			const { x, y } = across(event)
			if (y < rulerHeight()) {
				target = undefined
				canvas.style.cursor = loopEdgeAt(x, y) === undefined ? "text" : "ew-resize"
			} else {
				target = capturing.capture(x, y - rulerHeight() + scroller.scrollTop)
				canvas.style.cursor = cursorOf(target)
			}
			redraw()
		},
		{ signal }
	)
	canvas.addEventListener(
		"pointerleave",
		() => {
			if (!dragging.active) {
				target = undefined
				redraw()
			}
		},
		{ signal }
	)
	canvas.addEventListener(
		EVENT_DOUBLE_CLICK,
		(event) => {
			const pointer = pointerOf(event),
				{ y } = across(event)
			const { arrangement } = context
			if (!arrangement) {
				return
			}
			if (y < rulerHeight()) {
				if (y >= LOOP_TOP) {
					context.setLoop(null)
				}
				return
			}
			const held = capturing.capture(pointer.x, pointer.y)
			if (held.type === "point") {
				const gone = new Set([held.point])
				editing.run("Delete point", removePoints(arrangement, held.row, gone))
			} else if (held.type === "clip") {
				const { clip, part } = held
				if (part === "fade-in") {
					const curveIn = after(FADE_CURVES, clip.curveIn)
					editing.run(
						"Fade curve",
						changeClips(arrangement, new Set([clip]), { curveIn })
					)
				} else if (part === "fade-out") {
					const curveOut = after(FADE_CURVES, clip.curveOut)
					editing.run(
						"Fade curve",
						changeClips(arrangement, new Set([clip]), { curveOut })
					)
				} else {
					range.show(clip.start, clip.start + clip.duration)
				}
			} else if (held.row?.kind === "automation") {
				const { row } = held
				const time = pointer.shift ? pointer.time : snapping.snap(pointer.time)
				const value = row.parameter.fromUnit(yToUnit(pointer.y, row))
				editing.select({ track: row.track, lane: row })
				editing.run("Add point", addPoint(arrangement, row, time, value))
			}
		},
		{ signal }
	)
	scroller.addEventListener(
		EVENT_WHEEL,
		(event) => {
			if (event.ctrlKey || event.metaKey) {
				event.preventDefault()
				event.stopPropagation()
				range.scale(Math.exp(-event.deltaY / 300), Math.max(0, across(event).x))
			} else if (event.altKey) {
				event.preventDefault()
				event.stopPropagation()
				layout.trackHeight *= Math.exp(-event.deltaY / 500)
			}
		},
		{ signal, passive: false }
	)
	installKeys(scroller, commands, context)

	if (typeof ResizeObserver === "function") {
		let resizing = 0
		const watch = new ResizeObserver(() => {
			// Not at once, as this can change the size again
			cancelAnimationFrame(resizing)
			resizing = requestAnimationFrame(measure)
		})
		watch.observe(scroller)
		signal.addEventListener("abort", () => {
			watch.disconnect()
			cancelAnimationFrame(resizing)
		})
	}
	signal.addEventListener("abort", () => cancelAnimationFrame(frame))
	layout.update(context.arrangement)
	measure()
	return {
		element: scroller,
		redraw,
		locate(event) {
			const { x, y } = across(event)
			if (!context.arrangement || x < 0 || y < rulerHeight() || y > scroller.clientHeight) {
				return undefined
			}
			const pointer = pointerOf(event)
			const time = Math.max(0, snapping.snap(pointer.time))
			return { time, track: layout.trackAt(pointer.y) }
		}
	}
}

function cursorOf(target: Target): string {
	switch (target.type) {
		case "clip":
			return target.part === "body"
				? "grab"
				: target.part.startsWith("fade")
					? "pointer"
					: "ew-resize"
		case "point":
			return "move"
		case "line":
			return "ns-resize"
		default:
			return "default"
	}
}
