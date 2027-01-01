/** Edits to clips */
import {
	tempoMap,
	type ArrangementClip,
	type ArrangementTrack,
	type AudioArrangement
} from "../arrangement.ts"
import { byStart, withTracks, type Edit } from "./edit.ts"
import { contentAt, extentOf, sliceClip, wrap } from "./slice.ts"

export type ClipSet = ReadonlySet<ArrangementClip>
export type Edge = "start" | "end"

/** Seconds of the shortest clip an edit can leave */
const SHORTEST = 0.005

const holds = (track: ArrangementTrack, clips: ClipSet) =>
	track.clips.some((clip) => clips.has(clip))

/** Replace each of some clips with others, which may be none */
function replace(
	arrangement: AudioArrangement,
	clips: ClipSet,
	make: (clip: ArrangementClip) => ArrangementClip[]
): Edit {
	const made: ArrangementClip[] = []
	const tracks = arrangement.tracks.map((track) => {
		if (!holds(track, clips)) {
			return track
		}
		const next = track.clips.flatMap((clip) => {
			if (!clips.has(clip)) {
				return [clip]
			}
			const others = make(clip)
			made.push(...others)
			return others
		})
		return { ...track, clips: next.sort(byStart) }
	})
	return { arrangement: withTracks(arrangement, tracks), clips: made }
}

/** A clip some quarter notes on. Loops keep their length in beats, and one-shots in seconds. */
function shift(
	clip: ArrangementClip,
	{ tempos, ppq, media }: AudioArrangement,
	beats: number
): ArrangementClip {
	const map = tempoMap(tempos, ppq)
	const move = (time: number) => map.seconds(map.tick(time) + beats * ppq)
	const start = move(clip.start)
	if (media[clip.media].type === "oneshot" || clip.map) {
		return { ...clip, start }
	}
	const duration = move(clip.start + clip.duration) - start
	const scale = duration / clip.duration
	return {
		...clip,
		start,
		duration,
		fadeIn: clip.fadeIn * scale,
		fadeOut: clip.fadeOut * scale
	}
}

/** Move clips by quarter notes and by tracks, or leave them and move copies. They stop together
 * at bar one and at the outermost tracks.
 */
export function moveClips(
	arrangement: AudioArrangement,
	clips: ClipSet,
	{ beats, tracks: rows = 0, copy = false }: { beats: number; tracks?: number; copy?: boolean }
): Edit {
	const { tracks, tempos, ppq } = arrangement
	const map = tempoMap(tempos, ppq)
	const first = Math.min(...[...clips].map(({ start }) => map.tick(start) / ppq))
	const by = Math.max(beats, Math.min(0, -first))
	const held = tracks.flatMap((track, index) => (holds(track, clips) ? [index] : []))
	const open = (index: number) => tracks[index] && !tracks[index].recording
	let down = rows
	while (down && !held.every((index) => open(index + down))) {
		down -= Math.sign(down)
	}
	const made: ArrangementClip[] = []
	const moved = tracks.map((track, index) => {
		const arriving = (tracks[index - down]?.clips ?? [])
			.filter((clip) => clips.has(clip))
			.map((clip) => shift(clip, arrangement, by))
		if (!arriving.length && !holds(track, clips)) {
			return track
		}
		made.push(...arriving)
		const staying = copy ? track.clips : track.clips.filter((clip) => !clips.has(clip))
		return { ...track, clips: [...staying, ...arriving].sort(byStart) }
	})
	return { arrangement: withTracks(arrangement, moved), clips: made }
}

/** Move one edge of some clips by seconds, showing more or less of their files */
export function trimClips(
	arrangement: AudioArrangement,
	clips: ClipSet,
	edge: Edge,
	seconds: number
): Edit {
	return replace(arrangement, clips, (clip) => {
		const [least, most] = extentOf(clip, arrangement)
		const { duration, start } = clip
		if (edge === "start") {
			const from = Math.min(seconds, duration - SHORTEST)
			return [
				sliceClip(clip, arrangement, Math.max(least, Math.min(0, -start), from), duration)
			]
		}
		const to = Math.min(most, Math.max(SHORTEST, duration + seconds))
		return [sliceClip(clip, arrangement, 0, to)]
	})
}

/** Cut clips in two at a time, and select what is after it */
export function splitClips(arrangement: AudioArrangement, clips: ClipSet, time: number): Edit {
	const after: ArrangementClip[] = []
	const edit = replace(arrangement, clips, (clip) => {
		const at = time - clip.start
		if (at < SHORTEST || at > clip.duration - SHORTEST) {
			return [clip]
		}
		const right = { ...sliceClip(clip, arrangement, at, clip.duration), fadeIn: 0 }
		after.push(right)
		return [{ ...sliceClip(clip, arrangement, 0, at), fadeOut: 0 }, right]
	})
	return after.length ? { ...edit, clips: after } : { arrangement, clips }
}

/** Play another part of the file without moving the clip. Seconds are of the arrangement. */
export function slipClips(arrangement: AudioArrangement, clips: ClipSet, seconds: number): Edit {
	return replace(arrangement, clips, (clip) => {
		const { type, duration } = arrangement.media[clip.media]
		const length = contentAt(clip, arrangement, clip.duration)
		const offset = clip.offset - (seconds * length) / clip.duration
		const most = Math.max(clip.offset, duration - length)
		return [
			{
				...clip,
				offset:
					type === "loop" && duration
						? wrap(offset, duration)
						: Math.min(most, Math.max(0, offset))
			}
		]
	})
}

/** Set a fade's length in seconds. It stops at the clip's other fade. */
export function fadeClips(
	arrangement: AudioArrangement,
	clips: ClipSet,
	edge: Edge,
	seconds: number
): Edit {
	return replace(arrangement, clips, (clip) => {
		const fit = (other: number) =>
			Math.min(Math.max(0, clip.duration - other), Math.max(0, seconds))
		return [
			edge === "start"
				? { ...clip, fadeIn: fit(clip.fadeOut) }
				: { ...clip, fadeOut: fit(clip.fadeIn) }
		]
	})
}

export const changeClips = (
	arrangement: AudioArrangement,
	clips: ClipSet,
	change: Partial<Pick<ArrangementClip, "gain" | "pitch" | "curveIn" | "curveOut">>
): Edit => replace(arrangement, clips, (clip) => [{ ...clip, ...change }])

/** Whether a clip can be turned round. One that follows a deck's path cannot. */
export const canReverse = (clip: ArrangementClip, { media }: AudioArrangement) =>
	!clip.map && media[clip.media].duration > 0

/** Play the same part of their files the other way */
export function reverseClips(arrangement: AudioArrangement, clips: ClipSet): Edit {
	return replace(arrangement, clips, (clip) => {
		if (!canReverse(clip, arrangement)) {
			return [clip]
		}
		const { type, duration } = arrangement.media[clip.media]
		const offset = duration - clip.offset - contentAt(clip, arrangement, clip.duration)
		return [
			{
				...clip,
				reversed: !clip.reversed,
				offset: type === "loop" ? wrap(offset, duration) : Math.max(0, offset)
			}
		]
	})
}

export const removeClips = (arrangement: AudioArrangement, clips: ClipSet): Edit =>
	replace(arrangement, clips, () => [])

/** Add clips to tracks, by the tracks' indexes */
export function insertClips(
	arrangement: AudioArrangement,
	made: readonly { clip: ArrangementClip; track: number }[]
): Edit {
	const tracks = arrangement.tracks.map((track, index) => {
		const arriving = made.filter((one) => one.track === index).map(({ clip }) => clip)
		return arriving.length
			? { ...track, clips: [...track.clips, ...arriving].sort(byStart) }
			: track
	})
	return { arrangement: withTracks(arrangement, tracks), clips: made.map(({ clip }) => clip) }
}

export interface Clipboard {
	/** Clips, and how many tracks each was below the first */
	clips: { clip: ArrangementClip; row: number }[]
	/** Where the earliest began, in quarter notes */
	beats: number
}
export function copyClips(
	{ tracks, tempos, ppq }: AudioArrangement,
	clips: ClipSet
): Clipboard | undefined {
	const held = tracks.flatMap((track, row) =>
		track.clips.filter((clip) => clips.has(clip)).map((clip) => ({ clip, row }))
	)
	if (!held.length) {
		return undefined
	}
	const top = Math.min(...held.map(({ row }) => row))
	const first = Math.min(...held.map(({ clip }) => clip.start))
	return {
		clips: held.map(({ clip, row }) => ({ clip, row: row - top })),
		beats: tempoMap(tempos, ppq).tick(first) / ppq
	}
}
/** Add copied clips from a time on, starting at a track. Any below the last track go in it. */
export function pasteClips(
	arrangement: AudioArrangement,
	{ clips, beats }: Clipboard,
	track: number,
	time: number
): Edit {
	const { tracks, tempos, ppq } = arrangement
	const open = tracks.flatMap(({ recording }, index) => (recording ? [] : [index]))
	if (!open.length) {
		return { arrangement }
	}
	const by = tempoMap(tempos, ppq).tick(time) / ppq - beats
	const top = Math.max(0, open.indexOf(track))
	return insertClips(
		arrangement,
		clips.map(({ clip, row }) => ({
			clip: shift(clip, arrangement, by),
			track: open[Math.min(open.length - 1, top + row)]
		}))
	)
}
