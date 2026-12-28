import { sounding, type AudioArrangement } from "./arrangement.ts"
import type { ArrangementAudio, DecodeAudio } from "./audio.ts"
import { connectTracks, placeClips, startClip } from "./graph.ts"
import { Sounds } from "./sounds.ts"

/** Seconds to render between fetches of the audio that comes next */
const STEP = 8

export interface RenderOptions {
	sampleRate?: number
	decode?: DecodeAudio
	/** Seconds to add for echoes to die away */
	tail?: number
	onProgress?(done: number): void
}

/** Mix down an arrangement. `problems` lists the media that could not be played. */
export async function renderArrangement(
	arrangement: AudioArrangement,
	audio: readonly (ArrangementAudio | undefined)[],
	{ sampleRate = arrangement.rate ?? 44100, decode, tail = 0, onProgress }: RenderOptions = {}
): Promise<{ buffer: AudioBuffer; problems: number[] }> {
	const { duration, tracks: all } = arrangement
	if (!duration) {
		throw new Error("There is nothing to render")
	}
	const context = new OfflineAudioContext(
		2,
		Math.ceil((duration + tail) * sampleRate),
		sampleRate
	)
	const sounds = new Sounds(arrangement.media, audio, { sampleRate, decode })
	const tracks = connectTracks(context, arrangement, context.destination, 0, 0)
	const queue = placeClips(arrangement).filter(({ track }) => sounding(all[track], arrangement))
	const problems = new Set<number>()
	const fill = async (until: number) => {
		while (queue.length && queue[0].clip.start < until) {
			const { clip, track } = queue.shift()!
			const at = Math.max(0, -clip.start)
			if (at >= clip.duration) {
				continue
			}
			const sound = await sounds.clip(clip, arrangement).catch(() => null)
			if (sound) {
				startClip(context, clip, sound, tracks[track].input, at, clip.start + at)
			} else {
				problems.add(clip.media)
			}
		}
	}
	for (let time = STEP; time < duration; time += STEP) {
		void context.suspend(time).then(async () => {
			onProgress?.(time / duration)
			await fill(time + STEP + 1)
			void context.resume()
		})
	}
	await fill(STEP + 1)
	const buffer = await context.startRendering()
	return { buffer, problems: [...problems] }
}
