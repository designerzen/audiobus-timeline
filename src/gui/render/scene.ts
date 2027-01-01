import type { AudioArrangement } from "../../arrangement.ts"
import type { Selection } from "../../editing/editing.ts"
import type { Grid } from "../../grid.ts"
import type { Peaks } from "../../sounds.ts"
import type { Target } from "../capturing.ts"
import type { LaneLayout } from "../layout.ts"
import type { TimelineRange } from "../range.ts"

export interface Palette {
	ink: string
	line: string
	surface: string
	accent: string
	font: string
}
/** Everything that one drawing of the timeline is made from */
export interface Scene {
	paint: CanvasRenderingContext2D
	width: number
	height: number
	/** Width of the track headers, which are not drawn */
	head: number
	/** Height of the ruler */
	ruler: number
	/** Pixels scrolled down */
	top: number
	range: TimelineRange
	layout: LaneLayout
	arrangement: AudioArrangement
	peaks: ReadonlyMap<number, Peaks>
	/** Whether a media file is there to play */
	has(media: number): boolean
	selection: Selection
	/** What the pointer is over or holding */
	target?: Target
	grid?: Grid
	/** Seconds that repeat */
	loop?: [number, number]
	/** A box being drawn around things, in pixels from the first moment in view and the first row */
	marquee?: { x: number; y: number; width: number; height: number }
	palette: Palette
}

export const xOf = ({ head, range }: Scene, time: number) => head + range.toX(time)
export const yOf = ({ ruler, top }: Scene, y: number) => ruler + y - top

/** Draw within a box */
export function within(
	{ paint }: Scene,
	[x, y, width, height]: [number, number, number, number],
	draw: () => void
): void {
	paint.save()
	paint.beginPath()
	paint.rect(x, y, Math.max(0, width), Math.max(0, height))
	paint.clip()
	draw()
	paint.restore()
}

/** Size a canvas for the screen's pixels, and clear it */
export function fitCanvas(
	canvas: HTMLCanvasElement,
	width: number,
	height: number
): CanvasRenderingContext2D | null {
	const ratio = globalThis.devicePixelRatio || 1
	const w = Math.max(1, Math.round(width * ratio)),
		h = Math.max(1, Math.round(height * ratio))
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w
		canvas.height = h
		canvas.style.width = `${width}px`
		canvas.style.height = `${height}px`
	}
	const paint = canvas.getContext("2d")
	paint?.setTransform(ratio, 0, 0, ratio, 0, 0)
	paint?.clearRect(0, 0, width, height)
	return paint
}
