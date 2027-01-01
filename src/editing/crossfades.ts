/** Crossfades between clips that overlap on a track. A crossfade is not stored as such: it is a
 * fade out and a fade in that both last exactly as long as the overlap.
 */
import type { ArrangementClip, AudioArrangement } from "../arrangement.ts"
import type { ClipSet } from "./clips.ts"
import { withTracks, type Edit } from "./edit.ts"

/** Seconds that clips may overlap and still only be joined end to end */
const NEAR = 0.001
/** Curves whose powers add up to the same all the way through */
const POWER_IN = 2
const POWER_OUT = -2

const endOf = ({ start, duration }: ArrangementClip) => start + duration
/** Seconds that one clip runs on into the next, unless the next is over first */
const overlapOf = (a: ArrangementClip, b: ArrangementClip) =>
	endOf(b) > endOf(a) && b.start > a.start ? endOf(a) - b.start : 0

export interface Crossfade {
	out: ArrangementClip
	in: ArrangementClip
	start: number
	end: number
}
/** The crossfades on a track, whose clips must be in order */
export function crossfadesOf(clips: readonly ArrangementClip[]): Crossfade[] {
	return clips.slice(1).flatMap((next, index) => {
		const clip = clips[index],
			overlap = overlapOf(clip, next)
		return overlap > NEAR &&
			Math.abs(clip.fadeOut - overlap) < NEAR &&
			Math.abs(next.fadeIn - overlap) < NEAR
			? [{ out: clip, in: next, start: next.start, end: endOf(clip) }]
			: []
	})
}

type Pair = [ArrangementClip, ArrangementClip]
/** Change neighbouring clips where the edit acted on either */
function changePairs(
	{ arrangement, clips = [] }: Edit,
	change: (a: ArrangementClip, b: ArrangementClip) => Pair
): Edit {
	const acted = new Set(clips)
	const tracks = arrangement.tracks.map((track) => {
		if (!track.clips.some((clip) => acted.has(clip))) {
			return track
		}
		const next = [...track.clips]
		for (let i = 1; i < next.length; i++) {
			const pair: Pair = [next[i - 1], next[i]]
			if (!pair.some((clip) => acted.has(clip))) {
				continue
			}
			for (const [side, clip] of change(...pair).entries()) {
				next[i - 1 + side] = clip
				if (acted.delete(pair[side])) {
					acted.add(clip)
				}
			}
		}
		return { ...track, clips: next }
	})
	return { arrangement: withTracks(arrangement, tracks), clips: acted }
}

const loosen = (edit: Edit) =>
	changePairs(edit, (a, b) =>
		crossfadesOf([a, b]).length
			? [
					{ ...a, fadeOut: 0 },
					{ ...b, fadeIn: 0 }
				]
			: [a, b]
	)
/** Fade clips into each other wherever they overlap. Curves chosen by hand are kept. */
export const crossfade = (edit: Edit): Edit =>
	changePairs(edit, (a, b) => {
		const overlap = overlapOf(a, b)
		if (overlap <= NEAR) {
			return [a, b]
		}
		const shaped = a.curveOut !== 1 || b.curveIn !== 1
		return [
			{
				...a,
				fadeIn: Math.min(a.fadeIn, a.duration - overlap),
				fadeOut: overlap,
				curveOut: shaped ? a.curveOut : POWER_OUT
			},
			{
				...b,
				fadeIn: overlap,
				fadeOut: Math.min(b.fadeOut, b.duration - overlap),
				curveIn: shaped ? b.curveIn : POWER_IN
			}
		]
	})

/** Run an edit that moves clips or their edges, undoing the crossfades they leave and making those
 * they arrive at. `copies` leaves the originals with theirs.
 */
export function withCrossfades(
	arrangement: AudioArrangement,
	clips: ClipSet,
	edit: (arrangement: AudioArrangement, clips: ClipSet) => Edit,
	copies = false
): Edit {
	if (copies) {
		return crossfade(edit(arrangement, clips))
	}
	const loose = loosen({ arrangement, clips })
	return crossfade(edit(loose.arrangement, new Set(loose.clips)))
}
