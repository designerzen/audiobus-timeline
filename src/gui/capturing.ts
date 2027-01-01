/** What is under the pointer */
import {
	envelopeAt,
	type ArrangementClip,
	type ArrangementPoint,
	type AudioArrangement
} from "../arrangement.ts"
import { pointsOf } from "../editing/automation.ts"
import type { AutomationRow, LaneLayout, Row, TrackRow } from "./layout.ts"
import type { TimelineRange } from "./range.ts"

/** Pixels around an edge, handle or point that still take hold of it */
const GRIP = 7
/** Clips narrower than this can only be moved, as their edges would leave nothing between them */
const NARROW = 26
/** Pixels between a row's edge and its clips, and the height that fades are pulled from */
export const CLIP_MARGIN = 3
export const FADE_GRIP = 16

export type ClipPart = "body" | "start" | "end" | "fade-in" | "fade-out"
export type Target =
	| { type: "clip"; part: ClipPart; clip: ArrangementClip; row: TrackRow }
	| { type: "point"; point: ArrangementPoint; row: AutomationRow }
	/** The line between two points */
	| { type: "line"; between: ArrangementPoint[]; row: AutomationRow }
	| { type: "empty"; row?: Row }

/** Where a value's line runs within its row */
export const LANE_MARGIN = 7
export const unitToY = (unit: number, { y, height }: Pick<Row, "y" | "height">) =>
	y + LANE_MARGIN + (1 - unit) * (height - LANE_MARGIN * 2)
export const yToUnit = (at: number, { y, height }: Pick<Row, "y" | "height">) =>
	Math.min(1, Math.max(0, 1 - (at - y - LANE_MARGIN) / (height - LANE_MARGIN * 2)))

/** Finds clips, points and their handles by where they are drawn. `y` is from the first row. */
export class TimelineCapturing {
	private readonly range: TimelineRange
	private readonly layout: LaneLayout
	private readonly read: () => AudioArrangement | undefined

	constructor(
		range: TimelineRange,
		layout: LaneLayout,
		read: () => AudioArrangement | undefined
	) {
		this.range = range
		this.layout = layout
		this.read = read
	}
	capture(x: number, y: number): Target {
		const arrangement = this.read(),
			row = this.layout.at(y)
		if (arrangement && row?.kind === "track") {
			return this.clipAt(arrangement, row, x, y) ?? { type: "empty", row }
		}
		if (arrangement && row?.kind === "automation") {
			return this.pointAt(arrangement, row, x, y) ?? { type: "empty", row }
		}
		return { type: "empty", row }
	}
	private clipAt(
		{ tracks }: AudioArrangement,
		row: TrackRow,
		x: number,
		y: number
	): Target | undefined {
		if (tracks[row.track].recording) {
			return undefined
		}
		const { range } = this
		const high = y - row.y - CLIP_MARGIN < FADE_GRIP
		// The last drawn is on top
		for (const clip of [...tracks[row.track].clips].reverse()) {
			const left = range.toX(clip.start),
				right = range.toX(clip.start + clip.duration)
			if (x < left - 2 || x > right + 2) {
				continue
			}
			const found = (part: ClipPart): Target => ({ type: "clip", part, clip, row })
			if (right - left < NARROW) {
				return found("body")
			}
			const near = (edge: number) => Math.abs(x - edge) <= GRIP
			if (high && near(Math.max(left + 4, range.toX(clip.start + clip.fadeIn)))) {
				return found("fade-in")
			}
			const fadeOut = range.toX(clip.start + clip.duration - clip.fadeOut)
			if (high && near(Math.min(right - 4, fadeOut))) {
				return found("fade-out")
			}
			return found(near(left) ? "start" : near(right) ? "end" : "body")
		}
		return undefined
	}
	private pointAt(
		arrangement: AudioArrangement,
		row: AutomationRow,
		x: number,
		y: number
	): Target | undefined {
		const points = pointsOf(arrangement, row)
		const { toUnit } = row.parameter
		let best: ArrangementPoint | undefined,
			away = GRIP + 1
		for (const point of points) {
			const distance = Math.hypot(
				x - this.range.toX(point.time),
				y - unitToY(toUnit(point.value), row)
			)
			if (distance < away) {
				best = point
				away = distance
			}
		}
		if (best) {
			return { type: "point", point: best, row }
		}
		const time = this.range.toTime(x)
		const after = points.findIndex((point) => point.time > time)
		const index = after < 0 ? points.length : after
		const between = points.slice(Math.max(0, index - 1), index + 1)
		if (!between.length) {
			return undefined
		}
		const value = envelopeAt(points, time, row.parameter.rest)
		return Math.abs(y - unitToY(toUnit(value), row)) <= GRIP
			? { type: "line", between, row }
			: undefined
	}
}
