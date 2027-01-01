import type { ArrangementClip, AudioArrangement } from "../arrangement.ts"
import { gridAt, type Grid, type GridUnit } from "../grid.ts"
import type { TimelineRange } from "./range.ts"

/** Pixels within which something pulls harder than the grid */
const PULL = 7

/** Lines times up with the grid, and with the edges of clips and sections */
export class Snapping {
	unit: GridUnit = "smart"
	private readonly range: TimelineRange
	private readonly read: () => AudioArrangement | undefined

	constructor(range: TimelineRange, read: () => AudioArrangement | undefined) {
		this.range = range
		this.read = read
	}
	grid(time = this.range.start): Grid | undefined {
		const arrangement = this.read()
		return arrangement && gridAt(arrangement, this.unit, this.range.zoom, time)
	}
	/** The nearest grid line, or a nearer edge. Clips being moved do not pull on themselves. */
	snap(time: number, moving?: ReadonlySet<ArrangementClip>): number {
		const grid = this.grid(time)
		if (!grid) {
			return time
		}
		const edge = this.edgeNear(time, moving)
		const line = grid.toTime(Math.round(grid.fromTime(time) / grid.step) * grid.step)
		return edge !== undefined && Math.abs(edge - time) <= Math.abs(line - time) ? edge : line
	}
	/** Whether an edge is close enough to a time to line up with */
	pulls(time: number, moving?: ReadonlySet<ArrangementClip>): boolean {
		return this.unit !== "off" && this.edgeNear(time, moving) !== undefined
	}
	/** One step of the grid from a time, or of a fixed length with the grid off */
	step(time: number, direction: -1 | 1): number {
		const grid = this.grid(time)
		if (!grid) {
			return Math.max(0, time + (direction * 10) / this.range.zoom)
		}
		const at = grid.fromTime(time) / grid.step
		const next = direction > 0 ? Math.floor(at + 1e-6) + 1 : Math.ceil(at - 1e-6) - 1
		return Math.max(0, grid.toTime(next * grid.step))
	}
	private edgeNear(time: number, moving?: ReadonlySet<ArrangementClip>): number | undefined {
		const { tracks, sections } = this.read()!
		const near = PULL / this.range.zoom
		let best: number | undefined,
			away = near
		const offer = (edge: number | null) => {
			if (edge !== null && Math.abs(edge - time) < away) {
				best = edge
				away = Math.abs(edge - time)
			}
		}
		for (const { clips } of tracks) {
			for (const clip of clips) {
				if (!moving?.has(clip)) {
					offer(clip.start)
					offer(clip.start + clip.duration)
				}
			}
		}
		for (const { start, end } of sections) {
			offer(start)
			offer(end)
		}
		return best
	}
}
