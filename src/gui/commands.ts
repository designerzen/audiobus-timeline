/** What the buttons and keys do */
import { barsAndBeats, type ArrangementClip } from "../arrangement.ts"
import { clockTime } from "../clock-time.ts"
import { movePoints, removePoints } from "../editing/automation.ts"
import { copyClips, moveClips, pasteClips, removeClips, splitClips } from "../editing/clips.ts"
import { crossfade, withCrossfades } from "../editing/crossfades.ts"
import type { Edit } from "../editing/edit.ts"
import { addMarker, addTrack, removeMarker, removeTrack } from "../editing/tracks.ts"
import { hasBars } from "../grid.ts"
import { beatsAt } from "../player.ts"
import type { TimelineContext } from "./context.ts"
import { EVENT_KEY_DOWN } from "./gui-events.ts"

/** Seconds within which the playhead counts as at a marker */
const AT_MARKER = 0.05
/** Height that a key moves automation by */
const UNIT_STEP = 0.02

export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

export class TimelineCommands {
	private readonly context: TimelineContext

	constructor(context: TimelineContext) {
		this.context = context
	}
	/** A time in words: its bar and beat, or the clock */
	describe(time: number): string {
		const arrangement = this.context.arrangement!
		return hasBars(arrangement) ? `bar ${barsAndBeats(arrangement, time)}` : clockTime(time)
	}
	private run(label: string, edit: Edit | undefined, message = label): void {
		if (edit && edit.arrangement !== this.context.arrangement) {
			this.context.editing.run(label, edit)
			this.context.say(message)
		}
	}
	private crossfaded(edit: Edit): Edit {
		return this.context.editing.crossfades ? crossfade(edit) : edit
	}

	undo(): void {
		const { editing, say } = this.context
		const label = editing.undoes
		if (label) {
			editing.undo()
			say(`Undid: ${label}`)
		}
	}
	redo(): void {
		const { editing, say } = this.context
		const label = editing.redoes
		if (label) {
			editing.redo()
			say(`Redid: ${label}`)
		}
	}
	/** Cut the selected clips at the playhead, or whatever is under it on the chosen track */
	split(): void {
		const { editing, arrangement, time } = this.context
		if (!arrangement) {
			return
		}
		const { clips, track } = editing.selection
		const here = ({ start, duration }: ArrangementClip) =>
			time > start && time < start + duration
		const own = arrangement.tracks[track]
		const under = own && !own.recording ? own.clips.filter(here) : []
		const chosen = clips.size ? [...clips].filter(here) : under
		if (!chosen.length) {
			this.context.say("Put the playhead over a clip to split it")
			return
		}
		this.run("Split", splitClips(arrangement, new Set(chosen), time))
	}
	remove(): void {
		const { editing, arrangement } = this.context
		const { clips, points, lane } = editing.selection
		if (!arrangement) {
			return
		}
		if (clips.size) {
			this.run(
				"Delete",
				withCrossfades(arrangement, clips, removeClips),
				`Deleted ${count(clips.size, "clip")}`
			)
		} else if (points.size && lane) {
			this.run(
				"Delete points",
				removePoints(arrangement, lane, points),
				`Deleted ${count(points.size, "point")}`
			)
		}
	}
	copy(): void {
		const { editing, arrangement, say } = this.context
		const copied = arrangement && copyClips(arrangement, editing.selection.clips)
		if (copied) {
			editing.clipboard = copied
			say(`Copied ${count(copied.clips.length, "clip")}`)
		}
	}
	cut(): void {
		if (this.context.editing.selection.clips.size) {
			this.copy()
			this.remove()
		}
	}
	paste(): void {
		const { editing, arrangement, time } = this.context
		if (arrangement && editing.clipboard) {
			const { track } = editing.selection
			this.run(
				"Paste",
				this.crossfaded(pasteClips(arrangement, editing.clipboard, track, time))
			)
		}
	}
	/** Copy the selected clips to straight after themselves */
	duplicate(): void {
		const { editing, arrangement } = this.context
		const { clips } = editing.selection
		if (!arrangement || !clips.size) {
			return
		}
		const start = Math.min(...[...clips].map((clip) => clip.start)),
			end = Math.max(...[...clips].map((clip) => clip.start + clip.duration))
		const beats = beatsAt(arrangement, end) - beatsAt(arrangement, start)
		this.run("Duplicate", this.crossfaded(moveClips(arrangement, clips, { beats, copy: true })))
	}
	selectAll(): void {
		const { editing, arrangement } = this.context
		const tracks = arrangement?.tracks.filter(({ recording }) => !recording) ?? []
		editing.select({ clips: new Set(tracks.flatMap(({ clips }) => clips)) })
	}
	/** Move what is selected along the grid, and by tracks or up and down */
	nudge(direction: -1 | 0 | 1, down: -1 | 0 | 1 = 0): void {
		const { editing, arrangement, snapping } = this.context
		const { clips, points, lane } = editing.selection
		if (!arrangement) {
			return
		}
		const first = Math.min(
			...[...clips].map(({ start }) => start),
			...[...points].map(({ time }) => time)
		)
		const to = direction ? snapping.step(first, direction) : first
		if (clips.size) {
			const beats = beatsAt(arrangement, to) - beatsAt(arrangement, first)
			const move = (from: typeof arrangement, held: typeof clips) =>
				moveClips(from, held, { beats, tracks: down })
			const edit = editing.crossfades
				? withCrossfades(arrangement, clips, move)
				: move(arrangement, clips)
			this.run("Move", edit, `Moved to ${this.describe(to)}`)
		} else if (points.size && lane) {
			const edit = movePoints(arrangement, lane, points, to - first, -down * UNIT_STEP)
			const [point] = edit.points ?? []
			const words = point && lane.parameter.format(point.value)
			this.run("Automation", edit, `${lane.parameter.name} ${words}, ${this.describe(to)}`)
		}
	}
	/** Select the next clip along the chosen track, and say what it is */
	step(direction: -1 | 1): void {
		const { editing, arrangement, range, say } = this.context
		const { track, clips } = editing.selection
		const all = arrangement?.tracks[track]
		if (!arrangement || !all?.clips.length || all.recording) {
			return
		}
		const held = all.clips.findIndex((clip) => clips.has(clip))
		const index = held < 0 ? (direction > 0 ? 0 : all.clips.length - 1) : held + direction
		const clip = all.clips[Math.min(all.clips.length - 1, Math.max(0, index))]
		editing.select({ clips: new Set([clip]) })
		range.reveal(clip.start)
		say(
			`${arrangement.media[clip.media].name}, ${this.describe(clip.start)}, ${Number(clip.duration.toFixed(2))} seconds`
		)
	}
	chooseTrack(index: number): void {
		const { editing, arrangement, say } = this.context
		const track = arrangement?.tracks[index]
		if (track) {
			editing.select({ track: index })
			say(`${track.name}, ${count(track.clips.length, "clip")}`)
		}
	}
	addTrack(): void {
		const { editing, arrangement } = this.context
		if (arrangement) {
			const { track } = editing.selection
			this.run("Add track", addTrack(arrangement, track))
			editing.select({ track: Math.min(track + 1, arrangement.tracks.length) })
		}
	}
	removeTrack(): void {
		const { editing, arrangement } = this.context
		const { track } = editing.selection
		const held = arrangement?.tracks[track]
		if (arrangement && held && !held.recording && arrangement.tracks.length > 1) {
			this.run("Delete track", removeTrack(arrangement, track), `Deleted ${held.name}`)
		}
	}
	/** Mark the playhead's place, or remove the marker that is there */
	toggleMarker(): void {
		const { arrangement, time } = this.context
		if (!arrangement) {
			return
		}
		const held = arrangement.sections.findIndex(
			({ start, end }) => end === null && Math.abs(start - time) < AT_MARKER
		)
		if (held < 0) {
			this.run("Add marker", addMarker(arrangement, time))
		} else {
			this.run("Remove marker", removeMarker(arrangement, held))
		}
	}
	zoomToSelection(): void {
		const { editing, range } = this.context
		const clips = [...editing.selection.clips]
		if (clips.length) {
			range.show(
				Math.min(...clips.map(({ start }) => start)),
				Math.max(...clips.map(({ start, duration }) => start + duration))
			)
		} else {
			range.fit()
		}
	}
	/** Move the playhead one step of the grid */
	stepPlace(direction: -1 | 1): void {
		const { context } = this
		const to = context.snapping.step(context.time, direction)
		context.seek(to)
		context.range.reveal(to)
		context.say(this.describe(to))
	}
}

const ZOOM_KEY = 1.5
type Keys = Record<string, (commands: TimelineCommands, context: TimelineContext) => void>
/** Keys by name, with the modifiers that go with them in front */
const KEYS: Keys = {
	" ": (_, { device }) => device.toggle(),
	ArrowLeft: (commands) => commands.stepPlace(-1),
	ArrowRight: (commands) => commands.stepPlace(1),
	ArrowUp: (commands, { editing }) => commands.chooseTrack(editing.selection.track - 1),
	ArrowDown: (commands, { editing }) => commands.chooseTrack(editing.selection.track + 1),
	Home: (_, context) => context.seek(0),
	End: (_, context) => context.seek(context.arrangement!.duration),
	"[": (commands) => commands.step(-1),
	"]": (commands) => commands.step(1),
	"Alt+ArrowLeft": (commands) => commands.nudge(-1),
	"Alt+ArrowRight": (commands) => commands.nudge(1),
	"Alt+ArrowUp": (commands) => commands.nudge(0, -1),
	"Alt+ArrowDown": (commands) => commands.nudge(0, 1),
	Delete: (commands) => commands.remove(),
	Backspace: (commands) => commands.remove(),
	s: (commands) => commands.split(),
	m: (commands) => commands.toggleMarker(),
	a: (_, { layout, editing }) => layout.toggle(editing.selection.track),
	z: (commands) => commands.zoomToSelection(),
	"+": (_, { range }) => range.scale(ZOOM_KEY),
	"=": (_, { range }) => range.scale(ZOOM_KEY),
	"-": (_, { range }) => range.scale(1 / ZOOM_KEY),
	Escape: (_, { editing }) => editing.select({}),
	"Ctrl+a": (commands) => commands.selectAll(),
	"Ctrl+c": (commands) => commands.copy(),
	"Ctrl+x": (commands) => commands.cut(),
	"Ctrl+v": (commands) => commands.paste(),
	"Ctrl+d": (commands) => commands.duplicate(),
	"Ctrl+z": (commands) => commands.undo(),
	"Ctrl+y": (commands) => commands.redo(),
	"Ctrl+Shift+z": (commands) => commands.redo()
}

/** Have keys work while the lanes have focus. Pages around it do not hear the ones it uses. */
export function installKeys(
	target: HTMLElement,
	commands: TimelineCommands,
	context: TimelineContext
): void {
	target.addEventListener(
		EVENT_KEY_DOWN,
		(event) => {
			const { key, altKey, shiftKey, ctrlKey, metaKey } = event
			const command = ctrlKey || metaKey
			const name = key.length === 1 ? key.toLowerCase() : key
			const held = [
				command && "Ctrl",
				altKey && "Alt",
				// Shift only counts with others, as it is part of typing some keys
				shiftKey && command && "Shift"
			]
			const run = KEYS[[...held.filter(Boolean), name].join("+")]
			if (run && context.arrangement) {
				event.preventDefault()
				event.stopPropagation()
				run(commands, context)
			}
		},
		{ signal: context.signal }
	)
}
