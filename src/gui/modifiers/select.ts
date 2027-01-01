import { pointsOf } from "../../editing/automation.ts"
import type { Selection } from "../../editing/editing.ts"
import { unitToY } from "../capturing.ts"
import type { TimelineContext } from "../context.ts"
import type { AutomationRow } from "../layout.ts"
import type { Scene } from "../render/scene.ts"
import type { Modifier, Pointer } from "./modifier.ts"

/** Draw a box around clips, or around points when it begins in their lane */
export class MarqueeModifier implements Modifier {
	private readonly context: TimelineContext
	private readonly begin: Pointer
	private readonly lane?: AutomationRow
	private readonly show: (box: Scene["marquee"]) => void
	private readonly before: Selection

	constructor(
		context: TimelineContext,
		begin: Pointer,
		lane: AutomationRow | undefined,
		show: (box: Scene["marquee"]) => void
	) {
		this.context = context
		this.begin = begin
		this.lane = lane
		this.show = show
		this.before = context.editing.selection
	}
	update({ time, y, command }: Pointer): void {
		const { begin, context, lane } = this
		const from = Math.min(time, begin.time),
			to = Math.max(time, begin.time)
		const top = Math.min(y, begin.y),
			bottom = Math.max(y, begin.y)
		const { range } = context
		this.show({
			x: range.toX(from),
			y: top,
			width: (to - from) * range.zoom,
			height: bottom - top
		})
		if (lane) {
			this.selectPoints(lane, [from, to], [top, bottom], command)
		} else {
			this.selectClips([from, to], [top, bottom], command)
		}
	}
	private selectPoints(
		lane: AutomationRow,
		[from, to]: [number, number],
		[top, bottom]: [number, number],
		add: boolean
	): void {
		const { editing, arrangement } = this.context
		const inside = pointsOf(arrangement!, lane).filter((point) => {
			const y = unitToY(lane.parameter.toUnit(point.value), lane)
			return point.time >= from && point.time <= to && y >= top - 2 && y <= bottom + 2
		})
		const { lane: other, points } = this.before
		const same = other?.track === lane.track && other.parameter === lane.parameter
		editing.select({
			track: lane.track,
			lane,
			points: new Set([...(add && same ? points : []), ...inside])
		})
	}
	private selectClips(
		[from, to]: [number, number],
		[top, bottom]: [number, number],
		add: boolean
	): void {
		const { editing, arrangement, layout } = this.context
		const inside = layout.rows.flatMap((row) => {
			if (row.kind !== "track" || row.y > bottom || row.y + row.height < top) {
				return []
			}
			const { clips, recording } = arrangement!.tracks[row.track]
			return recording
				? []
				: clips.filter(({ start, duration }) => start < to && start + duration > from)
		})
		editing.select({ clips: new Set([...(add ? this.before.clips : []), ...inside]) })
	}
	approve(): void {
		this.show(undefined)
	}
	cancel(): void {
		this.show(undefined)
		this.context.editing.select(this.before)
	}
}
