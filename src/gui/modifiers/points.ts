import type { ArrangementPoint } from "../../arrangement.ts"
import { movePoints, type PointSet } from "../../editing/automation.ts"
import type { Edit } from "../../editing/edit.ts"
import { yToUnit } from "../capturing.ts"
import type { TimelineContext } from "../context.ts"
import type { AutomationRow } from "../layout.ts"
import { EditModifier, type Pointer } from "./modifier.ts"

/** Move points through time and up and down, or a line between two of them up and down alone */
export class PointMoveModifier extends EditModifier {
	protected readonly label = "Automation"
	private readonly context: TimelineContext
	private readonly row: AutomationRow
	private readonly points: PointSet
	private readonly begin: Pointer
	/** The point that was taken hold of, or undefined for a line */
	private readonly held?: ArrangementPoint

	constructor(
		context: TimelineContext,
		row: AutomationRow,
		begin: Pointer,
		held?: ArrangementPoint
	) {
		super(context.editing)
		this.context = context
		this.row = row
		this.points = context.editing.selection.points
		this.begin = begin
		this.held = held
	}
	protected edit({ time, y, shift }: Pointer): Edit {
		const { held, begin, row, before, points, context } = this
		const units = yToUnit(y, row) - yToUnit(begin.y, row)
		let seconds = 0
		if (held) {
			const to = held.time + time - begin.time
			// Up and down alone keeps its time, even off the grid
			const sideways = Math.abs(time - begin.time) * context.range.zoom > 3
			seconds = sideways ? (shift ? to : context.snapping.snap(to)) - held.time : 0
		}
		return movePoints(before, row, points, seconds, units)
	}
}
