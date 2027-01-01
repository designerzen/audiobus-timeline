/** How loud clips are over time, for drawing them */
import {
	along,
	clipLevel,
	clipTimeMap,
	envelopeAt,
	sounding,
	type ArrangementClip,
	type ArrangementTrack,
	type AudioArrangement
} from "./arrangement.ts"
import { PEAK_RATE, type Peaks } from "./sounds.ts"

type TimeMap = [number, number][]
interface Mapped {
	tempos: AudioArrangement["tempos"]
	duration: number
	map: TimeMap
}
/** Each clip's time map, until its file's length is learned */
const maps = new WeakMap<ArrangementClip, Mapped>()
function mapOf(clip: ArrangementClip, arrangement: AudioArrangement): TimeMap {
	const { tempos, media } = arrangement
	const { duration } = media[clip.media]
	let entry = maps.get(clip)
	if (!entry || entry.duration !== duration || entry.tempos !== tempos) {
		entry = { tempos, duration, map: clipTimeMap(clip, arrangement) }
		maps.set(clip, entry)
	}
	return entry.map
}

/** How many values of one level make one of the next */
const STEP = 4
const pyramids = new WeakMap<Uint8Array, Uint8Array[]>()
/** A waveform at ever coarser steps, so that drawing all of it is as quick as drawing a bar */
function pyramidOf(data: Uint8Array): Uint8Array[] {
	let levels = pyramids.get(data)
	if (!levels) {
		levels = [data]
		for (let fine = data; fine.length > STEP;) {
			const coarse = new Uint8Array(Math.ceil(fine.length / STEP))
			for (let i = 0; i < fine.length; i++) {
				const at = Math.floor(i / STEP)
				coarse[at] = Math.max(coarse[at], fine[i])
			}
			levels.push(coarse)
			fine = coarse
		}
		pyramids.set(data, levels)
	}
	return levels
}

/** A reader of a clip's loudest moment, 0 to 1, between two times into it. Its gain and fades
 * count, but not its track's level.
 */
export function clipPeaks(
	clip: ArrangementClip,
	arrangement: AudioArrangement,
	{ data, duration }: Peaks
): (from: number, to: number) => number {
	const map = mapOf(clip, arrangement),
		levels = pyramidOf(data)
	const loops = arrangement.media[clip.media].type === "loop"
	return (from, to) => {
		const a = clip.offset + along(map, from),
			b = clip.offset + along(map, to)
		let rate = PEAK_RATE,
			level = 0
		while (level < levels.length - 1 && Math.abs(b - a) * rate > STEP * 2) {
			rate /= STEP
			level++
		}
		const steps = Math.max(1, Math.ceil(Math.abs(b - a) * rate))
		let peak = 0
		for (let step = 0; step < steps; step++) {
			let time = a + ((b - a) * step) / steps
			if (loops) {
				time = ((time % duration) + duration) % duration
			}
			if (clip.reversed) {
				time = duration - time
			}
			peak = Math.max(peak, levels[level][Math.floor(time * rate)] ?? 0)
		}
		// A clip turned upside down is as loud
		return (peak / 255) * Math.abs(clipLevel(clip, (from + to) / 2))
	}
}

/** A DJ set's faders are drawn in its waveforms, to show which deck was heard */
export const deckLevel = (
	track: ArrangementTrack,
	{ booth }: AudioArrangement,
	time: number
): number =>
	booth ? envelopeAt(track.volumeEnvelope, time, 1) * envelopeAt(track.stemEnvelope, time, 1) : 1

/** Loudness of everything that sounds, in equal slices of the arrangement */
export function overviewPeaks(
	arrangement: AudioArrangement,
	peaks: ReadonlyMap<number, Peaks>,
	slices: number
): number[] {
	const { duration, tracks } = arrangement
	const slice = duration / slices,
		out = new Array<number>(slices).fill(0)
	for (const track of tracks) {
		if (!sounding(track, arrangement)) {
			continue
		}
		for (const clip of track.clips) {
			const wave = peaks.get(clip.media)
			if (!wave) {
				continue
			}
			const peakOf = clipPeaks(clip, arrangement, wave)
			const end = Math.min(slices, (clip.start + clip.duration) / slice)
			for (let i = Math.max(0, Math.floor(clip.start / slice)); i < end; i++) {
				const from = Math.max(0, i * slice - clip.start),
					to = Math.min(clip.duration, (i + 1) * slice - clip.start)
				const level = peakOf(from, to) * track.volume
				out[i] = Math.max(out[i], level * deckLevel(track, arrangement, i * slice))
			}
		}
	}
	return out
}
