import {
	sameContent,
	type ArrangementClip,
	type ArrangementPoint,
	type AudioArrangement
} from "../arrangement.ts"
import type { OutputTimeline } from "../output-timeline.ts"
import { EVENT_ARRANGEMENT } from "../timeline.ts"
import type { Lane } from "./automation.ts"
import type { Clipboard } from "./clips.ts"
import type { Edit } from "./edit.ts"

/** Other clips, points or tracks are selected */
export const EVENT_SELECTION = "selection"
/** What can be undone or redone has changed */
export const EVENT_HISTORY = "history"

const LONGEST_HISTORY = 200

export interface Selection {
	/** Index of the track that is worked on */
	track: number
	clips: ReadonlySet<ArrangementClip>
	/** Where the selected points are */
	lane?: Lane
	points: ReadonlySet<ArrangementPoint>
}
interface State {
	arrangement: AudioArrangement
	selection: Selection
}
interface Step {
	label: string
	before: State
	after: State
}
const NOTHING: Selection = { track: 0, clips: new Set(), points: new Set() }

/** Changes a device's project, with a selection and undo.
 *
 * A change is previewed as often as wanted, then committed as one step or cancelled. Previews are
 * drawn; the sound changes when they are committed.
 */
export class Editing extends EventTarget {
	/** Fade clips into each other where a move or trim makes them overlap */
	crossfades = true
	clipboard?: Clipboard
	private current: Selection = NOTHING
	private committed?: State
	private source?: AudioArrangement
	private past: Step[] = []
	private future: Step[] = []
	private readonly device: OutputTimeline

	constructor(device: OutputTimeline) {
		super()
		this.device = device
		device.timeline.addEventListener(EVENT_ARRANGEMENT, () => this.follow())
		this.follow()
	}
	private tell(type: string): void {
		this.dispatchEvent(new Event(type))
	}
	/** Start again if another project was opened */
	private follow(): void {
		const { project, source } = this.device.timeline
		if (source === this.source) {
			return
		}
		this.source = source
		this.past = []
		this.future = []
		this.current = NOTHING
		this.committed = project && { arrangement: project, selection: NOTHING }
		this.tell(EVENT_HISTORY)
		this.tell(EVENT_SELECTION)
	}

	get arrangement(): AudioArrangement | undefined {
		return this.device.timeline.project
	}
	get selection(): Selection {
		return this.current
	}
	/** Select something. Whatever is left out is no longer selected, apart from the track. */
	select(selection: Partial<Selection>): void {
		this.current = { ...NOTHING, track: this.current.track, ...selection }
		if (this.committed && this.committed.arrangement === this.arrangement) {
			this.committed = { ...this.committed, selection: this.current }
		}
		this.tell(EVENT_SELECTION)
	}

	/** Show an edit without keeping it */
	preview({ arrangement, clips, points }: Edit): void {
		const { track, lane } = this.current
		this.current = {
			track: Math.min(track, Math.max(0, arrangement.tracks.length - 1)),
			clips: new Set(clips),
			lane: points ? lane : undefined,
			points: new Set(points)
		}
		this.device.timeline.change(arrangement)
		this.tell(EVENT_SELECTION)
	}
	/** Go back to before the previews */
	cancel(): void {
		if (this.committed && this.committed.arrangement !== this.arrangement) {
			this.show(this.committed)
		}
	}
	/** Keep everything that changed since the last commit as one step */
	commit(label: string): void {
		const { committed: before, arrangement } = this
		if (!before || !arrangement || before.arrangement === arrangement) {
			return
		}
		const after = { arrangement, selection: this.current }
		this.past.push({ label, before, after })
		if (this.past.length > LONGEST_HISTORY) {
			this.past.shift()
		}
		this.future = []
		this.settle(before, after)
	}
	/** Make an edit as a step of its own */
	run(label: string, edit: Edit): void {
		this.preview(edit)
		this.commit(label)
	}
	private show({ arrangement, selection }: State): void {
		this.current = selection
		this.device.timeline.change(arrangement)
		this.tell(EVENT_SELECTION)
	}
	private settle(before: State, after: State): void {
		this.committed = after
		const { device } = this
		const { heard } = after.arrangement
		if (
			!sameContent(before.arrangement, after.arrangement) ||
			before.arrangement.heard !== heard
		) {
			device.edited()
		}
		device.commit()
		this.tell(EVENT_HISTORY)
	}

	/** What undoing would undo */
	get undoes(): string | undefined {
		return this.past.at(-1)?.label
	}
	get redoes(): string | undefined {
		return this.future.at(-1)?.label
	}
	undo(): void {
		this.cancel()
		const step = this.past.pop()
		if (step) {
			this.future.push(step)
			this.show(step.before)
			this.settle(step.after, step.before)
		}
	}
	redo(): void {
		this.cancel()
		const step = this.future.pop()
		if (step) {
			this.past.push(step)
			this.show(step.after)
			this.settle(step.before, step.after)
		}
	}
}

const held = new WeakMap<OutputTimeline, Editing>()
/** A device's editing, which outlasts its panel */
export function editingOf(device: OutputTimeline): Editing {
	const editing = held.get(device) ?? new Editing(device)
	held.set(device, editing)
	return editing
}
