import type { ArrangementClip } from "../../arrangement.ts"
import {
	fadeClips,
	moveClips,
	slipClips,
	trimClips,
	type ClipSet,
	type Edge
} from "../../editing/clips.ts"
import { withCrossfades } from "../../editing/crossfades.ts"
import type { Edit } from "../../editing/edit.ts"
import { beatsAt } from "../../player.ts"
import type { TimelineContext } from "../context.ts"
import { EditModifier, type Pointer } from "./modifier.ts"

/** Pixels across before a drag counts as sideways, so that changing track alone keeps the time */
const SIDEWAYS = 4

abstract class ClipModifier extends EditModifier {
	protected readonly context: TimelineContext
	protected readonly clips: ClipSet
	/** The clip that was taken hold of, which is the one lined up with the grid */
	protected readonly held: ArrangementClip
	protected readonly begin: Pointer

	constructor(context: TimelineContext, held: ArrangementClip, begin: Pointer) {
		super(context.editing)
		this.context = context
		this.clips = context.editing.selection.clips
		this.held = held
		this.begin = begin
	}
	protected snap(time: number, { shift }: Pointer): number {
		return shift ? time : this.context.snapping.snap(time, this.moving)
	}
	/** The clips as they are now drawn, which are not to line up with themselves */
	private get moving(): ClipSet {
		return this.editing.selection.clips
	}
	protected pulls(time: number, { shift }: Pointer): boolean {
		return !shift && this.context.snapping.pulls(time, this.moving)
	}
	protected withCrossfades(edit: Parameters<typeof withCrossfades>[2], copies = false): Edit {
		return this.editing.crossfades
			? withCrossfades(this.before, this.clips, edit, copies)
			: edit(this.before, this.clips)
	}
}

export class ClipMoveModifier extends ClipModifier {
	protected readonly label = "Move"

	protected edit(pointer: Pointer): Edit {
		const { begin, held, before, context } = this
		const by = pointer.time - begin.time
		const sideways = Math.abs(by) * context.range.zoom > SIDEWAYS
		const to = sideways ? this.snapEither(held.start + by, pointer) : held.start
		const from = context.layout.trackAt(begin.y) ?? 0
		const tracks = (context.layout.trackAt(pointer.y) ?? from) - from
		const beats = beatsAt(before, to) - beatsAt(before, held.start)
		return this.withCrossfades(
			(arrangement, clips) =>
				moveClips(arrangement, clips, { beats, tracks, copy: pointer.command }),
			pointer.command
		)
	}
	/** Line up the start, or the end if an edge is nearer to it */
	private snapEither(start: number, pointer: Pointer): number {
		const end = start + this.held.duration
		return this.pulls(end, pointer) && !this.pulls(start, pointer)
			? this.snap(end, pointer) - this.held.duration
			: this.snap(start, pointer)
	}
}

export class ClipTrimModifier extends ClipModifier {
	protected readonly label = "Trim"
	private readonly edge: Edge

	constructor(context: TimelineContext, held: ArrangementClip, begin: Pointer, edge: Edge) {
		super(context, held, begin)
		this.edge = edge
	}
	protected edit(pointer: Pointer): Edit {
		const { held, edge, begin } = this
		const from = edge === "start" ? held.start : held.start + held.duration
		const to = this.snap(from + pointer.time - begin.time, pointer)
		return this.withCrossfades((arrangement, clips) =>
			trimClips(arrangement, clips, edge, to - from)
		)
	}
}

export class ClipFadeModifier extends ClipModifier {
	protected readonly label = "Fade"
	private readonly edge: Edge

	constructor(context: TimelineContext, held: ArrangementClip, begin: Pointer, edge: Edge) {
		super(context, held, begin)
		this.edge = edge
	}
	protected edit({ time }: Pointer): Edit {
		const { held, edge, begin, before, clips } = this
		const by = time - begin.time
		const seconds = edge === "start" ? held.fadeIn + by : held.fadeOut - by
		return fadeClips(before, clips, edge, seconds)
	}
}

/** Move the audio within a clip, leaving the clip where it is */
export class ClipSlipModifier extends ClipModifier {
	protected readonly label = "Slip"

	protected edit({ time }: Pointer): Edit {
		return slipClips(this.before, this.clips, time - this.begin.time)
	}
}
