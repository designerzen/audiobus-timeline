import type { TimelineContext } from "../context.ts"
import type { Modifier, Pointer } from "./modifier.ts"

/** Choose what repeats: a new stretch of time, or one end of what there is */
export class LoopModifier implements Modifier {
	private readonly context: TimelineContext
	/** The end that stays */
	private readonly anchor: number
	private readonly show: (loop: [number, number] | undefined) => void
	private loop?: [number, number]

	constructor(
		context: TimelineContext,
		anchor: number,
		show: (loop: [number, number] | undefined) => void
	) {
		this.context = context
		this.anchor = anchor
		this.show = show
	}
	update({ time, shift }: Pointer): void {
		const { snapping } = this.context
		const to = Math.max(0, shift ? time : snapping.snap(time))
		this.loop = [Math.min(this.anchor, to), Math.max(this.anchor, to)]
		this.show(this.loop)
	}
	/** What is playing changes only now, as each change starts it again */
	approve(): void {
		const { loop } = this
		this.show(undefined)
		if (loop) {
			this.context.setLoop(loop[0] < loop[1] ? loop : null)
		}
	}
	cancel(): void {
		this.show(undefined)
	}
}
