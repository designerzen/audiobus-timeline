/** Which part of its file a clip plays, and how that changes as its edges move */
import {
	along,
	mediaBeatSeconds,
	tempoMap,
	type ArrangementClip,
	type AudioArrangement
} from "../arrangement.ts"

type Setting = Pick<AudioArrangement, "media" | "tempos" | "ppq">

const beatOf = (clip: ArrangementClip, { media }: Setting) =>
	media[clip.media].type === "oneshot" ? 0 : mediaBeatSeconds(media[clip.media])

/** Seconds of the file past a clip's offset, at a time into it that may lie outside the clip */
export function contentAt(clip: ArrangementClip, setting: Setting, at: number): number {
	if (clip.map) {
		return along(clip.map, at)
	}
	const beat = beatOf(clip, setting)
	if (!beat) {
		return at
	}
	const map = tempoMap(setting.tempos, setting.ppq)
	return ((map.tick(clip.start + at) - map.tick(clip.start)) / setting.ppq) * beat
}

/** A place in a file that repeats, brought back to its first time round */
export const wrap = (offset: number, duration: number) =>
	((offset % duration) + duration) % duration

/** How far a clip's edges can go before its file runs out, in seconds into the clip */
export function extentOf(clip: ArrangementClip, setting: Setting): [number, number] {
	const { type, duration } = setting.media[clip.media]
	if (clip.scratch) {
		return [0, clip.duration]
	}
	if (type === "loop") {
		return [-Infinity, Infinity]
	}
	const head = clip.offset,
		tail = duration ? duration - clip.offset : 0
	const beat = beatOf(clip, setting)
	let from = -head,
		to = tail
	if (clip.map) {
		// Past its ends, a path carries on at the speed it had there
		const [[x0, y0], [x1, y1]] = clip.map,
			[[x2, y2], [x3, y3]] = clip.map.slice(-2)
		const first = (y1 - y0) / (x1 - x0),
			last = (y3 - y2) / (x3 - x2)
		from = first > 0 ? x0 - (head + y0) / first : 0
		to = last > 0 ? x3 + (tail - y3) / last : 0
	} else if (beat) {
		const map = tempoMap(setting.tempos, setting.ppq),
			tick = map.tick(clip.start)
		from = map.seconds(tick - (head / beat) * setting.ppq) - clip.start
		to = map.seconds(tick + (tail / beat) * setting.ppq) - clip.start
	}
	return [Math.min(0, from), Math.max(clip.duration, to)]
}

/** The part of a clip between two times into it, in its place. Times outside the clip extend it. */
export function sliceClip(
	clip: ArrangementClip,
	setting: Setting,
	from: number,
	to: number
): ArrangementClip {
	const media = setting.media[clip.media],
		duration = to - from
	const skipped = contentAt(clip, setting, from)
	let offset = clip.offset + skipped
	if (media.type === "loop" && media.duration) {
		offset = wrap(offset, media.duration)
	} else if (!clip.map) {
		offset = Math.max(0, offset)
	}
	const fadeIn = Math.min(clip.fadeIn, duration)
	const slice: ArrangementClip = {
		...clip,
		start: clip.start + from,
		duration,
		offset,
		fadeIn,
		fadeOut: Math.min(clip.fadeOut, duration - fadeIn)
	}
	if (clip.map) {
		const times = clip.map.map(([x]) => x)
		const kept = [from, ...times.filter((x) => x > from && x < to), to]
		slice.map = kept.map((x) => [x - from, along(clip.map!, x) - skipped])
		if (clip.levels) {
			const levels = clip.levels.map((level, i): [number, number] => [times[i], level])
			slice.levels = kept.map((x) => along(levels, x))
		}
	}
	return slice
}
