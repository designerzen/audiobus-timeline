/** Edits to tracks and markers */
import type { ArrangementTrack, AudioArrangement } from "../arrangement.ts"
import { withTracks, type Edit } from "./edit.ts"

const without = <T>(list: readonly T[], index: number) => list.filter((_, i) => i !== index)

/** Add an empty track below one of the others */
export function addTrack(
	arrangement: AudioArrangement,
	after: number,
	name = `Track ${arrangement.tracks.length + 1}`
): Edit {
	const { tracks } = arrangement
	const track: ArrangementTrack = {
		id: Math.max(0, ...tracks.map(({ id }) => id || 0)) + 1,
		name,
		group: tracks[after]?.recording ? "" : (tracks[after]?.group ?? ""),
		volume: 1,
		pan: 0,
		mute: false,
		solo: false,
		volumeEnvelope: null,
		panEnvelope: null,
		clips: []
	}
	return {
		arrangement: {
			...arrangement,
			tracks: [...tracks.slice(0, after + 1), track, ...tracks.slice(after + 1)]
		}
	}
}
export const removeTrack = (arrangement: AudioArrangement, index: number): Edit => ({
	arrangement: withTracks(arrangement, without(arrangement.tracks, index))
})
export const renameTrack = (arrangement: AudioArrangement, index: number, name: string): Edit => ({
	arrangement: {
		...arrangement,
		tracks: arrangement.tracks.map((track, i) => (i === index ? { ...track, name } : track))
	}
})

export function addMarker(arrangement: AudioArrangement, time: number): Edit {
	const { sections } = arrangement
	const marker = { name: `Marker ${sections.length + 1}`, start: time, end: null }
	return {
		arrangement: {
			...arrangement,
			sections: [...sections, marker].sort((a, b) => a.start - b.start)
		}
	}
}
export const removeMarker = (arrangement: AudioArrangement, index: number): Edit => ({
	arrangement: { ...arrangement, sections: without(arrangement.sections, index) }
})
