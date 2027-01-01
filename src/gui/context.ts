import type { AudioArrangement } from "../arrangement.ts"
import { editingOf, type Editing } from "../editing/editing.ts"
import type { OutputTimeline } from "../output-timeline.ts"
import { beatsAt, secondsAt } from "../player.ts"
import type { Timeline } from "../timeline.ts"
import { LaneLayout } from "./layout.ts"
import { TimelineRange } from "./range.ts"
import { Snapping } from "./snapping.ts"

/** What the parts of a timeline's panel share.
 *
 * The panel shows the project at its own tempo, whatever tempo it is playing at, so that what is
 * edited is what is seen. Times here are seconds of the project.
 */
export class TimelineContext {
	readonly device: OutputTimeline
	readonly timeline: Timeline
	readonly editing: Editing
	readonly range = new TimelineRange()
	readonly layout = new LaneLayout()
	readonly snapping: Snapping
	/** Aborted when the panel closes */
	readonly signal: AbortSignal
	/** Show what happened, in words */
	readonly say: (message: string) => void

	constructor(device: OutputTimeline, signal: AbortSignal, say: (message: string) => void) {
		this.device = device
		this.timeline = device.timeline
		this.editing = editingOf(device)
		this.snapping = new Snapping(this.range, () => this.arrangement)
		this.signal = signal
		this.say = say
	}
	/** The project, which is what the panel draws and edits */
	get arrangement(): AudioArrangement | undefined {
		return this.timeline.project
	}
	/** Where it is playing, or will play from */
	get time(): number {
		const { project, arrangement, time, beats } = this.timeline
		return project && project !== arrangement ? secondsAt(project, beats) : time
	}
	seek(time: number): void {
		const { project, arrangement } = this.timeline
		if (project && arrangement) {
			this.device.seek(
				project === arrangement ? time : secondsAt(arrangement, beatsAt(project, time))
			)
		}
	}
	/** The times that repeat */
	get loop(): [number, number] | undefined {
		return this.arrangement && this.timeline.player.region(this.arrangement)
	}
	setLoop(between: [number, number] | null): void {
		const { project } = this.timeline
		if (project) {
			this.device.repeatBeats(
				between && [beatsAt(project, between[0]), beatsAt(project, between[1])]
			)
		}
	}
	/** Listen until the panel closes */
	on(target: EventTarget, types: readonly string[], run: () => void): void {
		for (const type of types) {
			target.addEventListener(type, run, { signal: this.signal })
		}
	}
}
