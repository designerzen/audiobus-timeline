import {
	clipTimeMap,
	type ArrangementClip,
	type ArrangementMedia,
	type AudioArrangement
} from "./arrangement.ts"
import {
	decodeArrangementAudio,
	toAudioBuffer,
	type ArrangementAudio,
	type DecodeAudio
} from "./audio.ts"
import { stretch } from "./stretch.ts"

/** Bytes of decoded audio to keep */
const BUDGET = 700e6
/** Waveform values a second */
export const PEAK_RATE = 100

/** Loudness of a file over time, 0 to 255 */
export interface Peaks {
	data: Uint8Array
	duration: number
}
/** How to play a clip: its buffer, rate, and where in the buffer it starts */
export interface ClipSound {
	buffer: AudioBuffer
	rate: number
	offset: number
	/** Zero unless the buffer repeats */
	loopEnd: number
	/** Follow this instead of the rate */
	map?: [number, number][]
}

function peaksOf(buffer: AudioBuffer): Uint8Array {
	const step = buffer.sampleRate / PEAK_RATE
	const peaks = new Uint8Array(Math.ceil(buffer.length / step))
	for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
		const data = buffer.getChannelData(channel)
		for (let i = 0; i < peaks.length; i++) {
			const end = Math.min(data.length, (i + 1) * step)
			let top = 0
			for (let x = Math.floor(i * step); x < end; x++) {
				top = Math.max(top, Math.abs(data[x]))
			}
			peaks[i] = Math.max(peaks[i], Math.min(255, Math.round(top * 255)))
		}
	}
	return peaks
}

/** Play a buffer along a hand's path. Cubic between samples; an average when moving fast. */
export function scratched(
	inputs: Float32Array[],
	clip: ArrangementClip,
	sampleRate: number
): Float32Array[] {
	const { offset, duration } = clip,
		map = clip.map!,
		levels = clip.levels!
	const length = Math.max(1, Math.round(duration * sampleRate))
	const outputs = inputs.map(() => new Float32Array(length))
	for (let k = 1; k < map.length; k++) {
		const [t0, y0] = map[k - 1],
			[t1, y1] = map[k]
		const from = Math.max(0, Math.round(t0 * sampleRate)),
			to = Math.min(length, Math.round(t1 * sampleRate))
		const speed = (y1 - y0) / (t1 - t0 || 1)
		const taps = Math.min(256, Math.max(1, Math.ceil(Math.abs(speed) - 0.2)))
		for (let n = from; n < to; n++) {
			const x = Math.min(1, Math.max(0, (n / sampleRate - t0) / (t1 - t0)))
			const level = (levels[k - 1] + (levels[k] - levels[k - 1]) * x) / taps
			if (level < 1e-5) {
				continue
			}
			const at = (offset + y0 + (y1 - y0) * x) * sampleRate
			for (let tap = 0; tap < taps; tap++) {
				const read = at + ((tap + 0.5) / taps - 0.5) * speed
				const i = Math.floor(read),
					f = read - i
				for (let c = 0; c < inputs.length; c++) {
					const data = inputs[c]
					const a = data[i - 1] ?? 0,
						b = data[i] ?? 0,
						d = data[i + 1] ?? 0,
						e = data[i + 2] ?? 0
					const bend = 2 * a - 5 * b + 4 * d - e + f * (3 * (b - d) + e - a)
					outputs[c][n] += level * (b + 0.5 * f * (d - a + f * bend))
				}
			}
		}
	}
	return outputs
}

const channelsOf = (buffer: AudioBuffer) =>
	Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel))

interface Entry {
	bytes: number
	promise: Promise<AudioBuffer | null>
}

export interface SoundsOptions {
	sampleRate: number
	decode?: DecodeAudio
	onPeaks?(media: number, peaks: Peaks): void
}

/** Decoded and stretched audio for one set of files, least recently used first out */
export class Sounds {
	readonly sampleRate: number
	private entries = new Map<string, Entry>()
	private media: ArrangementMedia[]
	private audio: readonly (ArrangementAudio | undefined)[]
	private options: SoundsOptions

	constructor(
		media: ArrangementMedia[],
		audio: readonly (ArrangementAudio | undefined)[],
		options: SoundsOptions
	) {
		this.media = media
		this.audio = audio
		this.options = options
		this.sampleRate = options.sampleRate
	}
	/** Look for a file again, as when one that was missing arrives */
	forget(media: number): void {
		for (const key of this.entries.keys()) {
			if (key.split("|")[1] === String(media)) {
				this.entries.delete(key)
			}
		}
	}
	private keep(
		key: string,
		make: () => Promise<AudioBuffer | null>
	): Promise<AudioBuffer | null> {
		let entry = this.entries.get(key)
		if (entry) {
			this.entries.delete(key)
		} else {
			const made: Entry = {
				bytes: 0,
				promise: make().then((buffer) => {
					made.bytes = buffer ? buffer.length * buffer.numberOfChannels * 4 : 0
					this.trim(key)
					return buffer
				})
			}
			made.promise.catch(() => {
				if (this.entries.get(key) === made) {
					this.entries.delete(key)
				}
			})
			entry = made
		}
		this.entries.set(key, entry)
		return entry.promise
	}
	private trim(current: string): void {
		let total = 0
		for (const { bytes } of this.entries.values()) {
			total += bytes
		}
		for (const [key, { bytes }] of this.entries) {
			if (total <= BUDGET) {
				break
			}
			if (key !== current && bytes) {
				this.entries.delete(key)
				total -= bytes
			}
		}
	}
	/** A media file as it is, or null if it is missing */
	file(media: number): Promise<AudioBuffer | null> {
		return this.keep(`file|${media}`, async () => {
			const audio = this.audio[media]
			if (!audio) {
				return null
			}
			const buffer = await decodeArrangementAudio(audio, this.sampleRate, this.options.decode)
			// ACID 3 did not note how long its files are
			this.media[media].duration ||= buffer.duration
			this.options.onPeaks?.(media, { data: peaksOf(buffer), duration: buffer.duration })
			return buffer
		})
	}
	private turned(media: number, reversed: boolean): Promise<AudioBuffer | null> {
		if (!reversed) {
			return this.file(media)
		}
		return this.keep(`reversed|${media}`, async () => {
			const buffer = await this.file(media)
			return (
				buffer &&
				toAudioBuffer(
					channelsOf(buffer).map((data) => data.slice().reverse()),
					buffer.sampleRate
				)
			)
		})
	}
	/** Null when the clip's file is missing */
	async clip(
		clip: ArrangementClip,
		arrangement: Pick<AudioArrangement, "media" | "tempos" | "ppq">
	): Promise<ClipSound | null> {
		const { sampleRate } = this
		const { offset, pitch } = clip
		const source = await this.turned(clip.media, clip.reversed)
		if (!source) {
			return null
		}
		if (clip.scratch) {
			const key = ["scratch", clip.media, clip.start, clip.duration].join("|")
			const buffer = await this.keep(key, async () =>
				toAudioBuffer(scratched(channelsOf(source), clip, sampleRate), sampleRate)
			)
			return buffer && { buffer, rate: 1, offset: 0, loopEnd: 0 }
		}
		const loop = this.media[clip.media].type === "loop"
		const map = clipTimeMap(clip, arrangement)
		const rates = map.slice(1).map(([x, y], i) => (y - map[i][1]) / (x - map[i][0]))
		const steady = Math.max(...rates) - Math.min(...rates) < 1e-6
		const rate = map.at(-1)![1] / clip.duration
		if (clip.varispeed && !pitch) {
			return loop && steady
				? { buffer: source, rate, offset, loopEnd: source.duration }
				: { buffer: source, rate, map, offset, loopEnd: 0 }
		}
		// Below a cent of pitch, resampling is cleaner than stretching
		if (steady && !pitch && Math.abs(rate - 1) < 5e-4) {
			return { buffer: source, rate, offset, loopEnd: loop ? source.duration : 0 }
		}
		const make = (key: string, points: [number, number][], length: number) =>
			this.keep([key, clip.media, clip.reversed, pitch].join("|"), async () =>
				toAudioBuffer(
					await stretch(source, { map: points, length, semitones: pitch, wrap: loop }),
					sampleRate
				)
			)
		if (steady) {
			const length = source.length / rate
			const points: [number, number][] = [
				[0, 0],
				[length, source.length]
			]
			const buffer = await make(`stretched ${rate.toFixed(6)}`, points, Math.ceil(length) + 1)
			const loopEnd = loop ? length / sampleRate : 0
			return buffer && { buffer, rate: 1, offset: offset / rate, loopEnd }
		}
		// The tempo changes inside this clip, so it gets a render of its own
		const points = map.map(([x, y]): [number, number] => [
			x * sampleRate,
			(offset + y) * sampleRate
		])
		const key = points.map((point) => point.map(Math.round)).join(" ")
		const buffer = await make(`clip ${key}`, points, Math.ceil(clip.duration * sampleRate))
		return buffer && { buffer, rate: 1, offset: 0, loopEnd: 0 }
	}
}
