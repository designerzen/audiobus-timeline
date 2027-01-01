import type { ArrangementClip, ArrangementPoint, AudioArrangement } from "../arrangement.ts"

/** What an edit makes: a new arrangement that shares whatever did not change, and the clips or
 * points that it acted on, as they are now. Edits never change what they are given, so a drag can
 * be drawn by running one again from where it began.
 */
export interface Edit {
	arrangement: AudioArrangement
	clips?: Iterable<ArrangementClip>
	points?: Iterable<ArrangementPoint>
}

const lastClipEnd = ({ tracks }: AudioArrangement) =>
	tracks.reduce(
		(last, { clips }) =>
			clips.reduce((end, { start, duration }) => Math.max(end, start + duration), last),
		0
	)

/** An arrangement with other tracks, and a length to suit */
export function withTracks(
	before: AudioArrangement,
	tracks: AudioArrangement["tracks"]
): AudioArrangement {
	const after = { ...before, tracks }
	const end = lastClipEnd(after)
	if (end) {
		// Whatever it had after its last clip, such as an echo dying away, it keeps
		const tail = Math.max(0, before.duration - lastClipEnd(before))
		const sections = before.sections.map((section) => section.end ?? section.start)
		after.duration = Math.max(end + tail, ...sections)
	}
	return after
}

export const byStart = (a: ArrangementClip, b: ArrangementClip) => a.start - b.start
export const byTime = (a: ArrangementPoint, b: ArrangementPoint) => a.time - b.time
