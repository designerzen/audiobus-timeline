import { sounding, tempoMap, type ArrangementTrack, type AudioArrangement } from "./arrangement.ts"
import type { ArrangementAudio, DecodeAudio } from "./audio.ts"
import { connectTracks, placeClips, startClip, type PlacedClip, type TrackNodes } from "./graph.ts"
import { Sounds, type Peaks } from "./sounds.ts"

/** Seconds ahead to decode */
const PREPARE = 25
/** Seconds ahead to hand to the audio thread. Browsers slow the timers of hidden pages to one a
 * second, which this covers.
 */
const SCHEDULE = 3
const TICK_MS = 200
const FADE = 0.004
const LEAD = 0.002
const SHORTEST_LOOP = 0.1
const METER_SAMPLES = 1024
const heardNow = new Float32Array(METER_SAMPLES)

export const EVENT_PLAYING = "playing"
export const EVENT_ENDED = "ended"
export const EVENT_PROBLEM = "problem"

/** Seconds from bar one, and quarter notes from it */
export const beatsAt = ({ tempos, ppq }: AudioArrangement, seconds: number) =>
	tempoMap(tempos, ppq).tick(seconds) / ppq
export const secondsAt = ({ tempos, ppq }: AudioArrangement, beats: number) =>
	tempoMap(tempos, ppq).seconds(beats * ppq)

/** One unbroken stretch of playing. The next one can be set to start exactly as it stops. */
interface Run {
	arrangement: AudioArrangement
	clips: PlacedClip[]
	/** Where in the arrangement it began, and when on the context's clock */
	from: number
	zero: number
	end: number
	bus: GainNode
	tracks: TrackNodes[]
	started: Set<PlacedClip>
	/** Those started that had audio to play */
	sounded: Set<PlacedClip>
	nodes: Set<AudioBufferSourceNode>
}

export interface ArrangementPlayerOptions {
	context: AudioContext
	destination: AudioNode
	decode?: DecodeAudio
	onPeaks?(media: number, peaks: Peaks): void
}
export interface StartOptions {
	/** When on the context's clock to be at that place. If it takes longer than that to get the
	 * audio ready, playing joins in late but in time.
	 */
	when?: number
	/** The same arrangement at another tempo */
	arrangement?: AudioArrangement
}

/** Plays an arrangement through an audio context that belongs to someone else. Clips are decoded
 * and stretched shortly before they are heard, so long mixes fit in memory.
 */
export class ArrangementPlayer extends EventTarget {
	arrangement?: AudioArrangement
	sounds?: Sounds
	/** Quarter notes to repeat between */
	loop: [number, number] | null = null
	private options: ArrangementPlayerOptions
	private runs: Run[] = []
	private request = 0
	private waiting = false
	private timer?: ReturnType<typeof setInterval>

	constructor(options: ArrangementPlayerOptions) {
		super()
		this.options = options
	}
	load(arrangement: AudioArrangement, audio: readonly (ArrangementAudio | undefined)[]): void {
		this.stop()
		this.arrangement = arrangement
		const { context, decode, onPeaks } = this.options
		this.sounds = new Sounds(arrangement.media, audio, {
			sampleRate: context.sampleRate,
			decode,
			onPeaks
		})
	}
	unload(): void {
		this.stop()
		this.arrangement = this.sounds = undefined
	}
	/** Whether it is playing, or about to once its audio is ready */
	get playing(): boolean {
		return this.waiting || this.runs.length > 0
	}
	/** Whether a start is still waiting for audio */
	get preparing(): boolean {
		return this.waiting
	}
	/** Seconds into the arrangement of what is heard now, or undefined if nothing is */
	get time(): number | undefined {
		const { context } = this.options
		return this.timeAt(context.currentTime - (context.outputLatency || 0))
	}
	timeAt(when: number): number | undefined {
		const run = this.runs.filter(({ zero }) => zero <= when).at(-1) ?? this.runs[0]
		return run && run.from + Math.max(0, when - run.zero)
	}
	/** The region that repeats, in seconds of the arrangement */
	region(arrangement = this.arrangement): [number, number] | undefined {
		if (!this.loop || !arrangement) {
			return undefined
		}
		const [start, end] = this.loop.map((beats) => secondsAt(arrangement, beats))
		return end - start >= SHORTEST_LOOP ? [start, end] : undefined
	}
	/** Where a time falls once the repeats are counted */
	fold(time: number, arrangement = this.arrangement): number {
		const region = this.region(arrangement)
		return region && time >= region[1]
			? region[0] + ((time - region[0]) % (region[1] - region[0]))
			: time
	}
	/** Play from a time, taking over from whatever is playing at that moment. Resolves to false if
	 * it was stopped or started again before the audio was ready.
	 */
	async start(
		from: number,
		{ when, arrangement = this.arrangement }: StartOptions = {}
	): Promise<boolean> {
		if (!arrangement) {
			return false
		}
		const { context } = this.options
		const request = ++this.request
		const before = this.playing
		this.waiting = true
		if (!before) {
			this.dispatchEvent(new Event(EVENT_PLAYING))
		}
		if (context.state !== "running") {
			await context.resume()
		}
		// Have everything that sounds at once ready, so it starts together
		const first = this.fold(from, arrangement)
		const clips = placeClips(arrangement)
		await Promise.all(
			this.between(clips, arrangement, first, first + 0.5).map((entry) =>
				this.prepare(entry, arrangement)
			)
		)
		if (request !== this.request) {
			return false
		}
		this.waiting = false
		this.arrangement = arrangement
		const now = context.currentTime
		let zero = when ?? now + 0.06
		if (zero < now + 0.02) {
			from += now + 0.05 - zero
			zero = now + 0.05
		}
		this.begin(clips, arrangement, this.fold(from, arrangement), zero)
		this.timer ??= setInterval(() => this.tick(), TICK_MS)
		this.tick()
		return true
	}
	/** Get the audio for a place ready, so that playing from it starts at once */
	warm(from: number, arrangement: AudioArrangement): void {
		for (const entry of this.between(placeClips(arrangement), arrangement, from, from + 4)) {
			void this.prepare(entry, arrangement)
		}
	}
	stop(): void {
		++this.request
		const before = this.playing
		this.waiting = false
		clearInterval(this.timer)
		this.timer = undefined
		const at = this.options.context.currentTime + FADE + 0.002
		for (const run of this.runs) {
			this.finish(run, at)
			setTimeout(() => run.bus.disconnect(), 100)
		}
		this.runs = []
		if (before) {
			this.dispatchEvent(new Event(EVENT_PLAYING))
		}
	}
	/** Files that were missing have arrived */
	refresh(media: Iterable<number>): void {
		for (const index of media) {
			this.sounds?.forget(index)
		}
		for (const run of this.runs) {
			run.started = new Set(run.sounded)
		}
	}
	/** How loud a track is now, 0 to 1 and over, after its fader */
	level(track: number): number {
		const { context } = this.options
		let peak = 0
		for (const { tracks } of this.runs) {
			const nodes = tracks[track]
			if (!nodes) {
				continue
			}
			if (!nodes.meter) {
				nodes.meter = context.createAnalyser()
				nodes.meter.fftSize = METER_SAMPLES
				nodes.fader.connect(nodes.meter)
			}
			nodes.meter.getFloatTimeDomainData(heardNow)
			for (const value of heardNow) {
				peak = Math.max(peak, Math.abs(value))
			}
		}
		return peak
	}
	/** A track's level, pan, mute or solo changed */
	mix(tracks: ArrangementTrack[]): void {
		const { currentTime } = this.options.context
		for (const run of this.runs) {
			// The next repeat of a loop is built from this
			run.arrangement = {
				...run.arrangement,
				tracks: run.arrangement.tracks.map((track, index) => {
					const { volume, pan, mute, solo } = tracks[index] ?? track
					return { ...track, volume, pan, mute, solo }
				})
			}
			for (const [index, { fader, pan }] of run.tracks.entries()) {
				const track = tracks[index]
				if (!track) {
					continue
				}
				const level = sounding(track, { tracks, heard: run.arrangement.heard })
					? track.volume
					: 0
				fader.gain.setTargetAtTime(level, currentTime, 0.01)
				pan.pan.setTargetAtTime(track.pan, currentTime, 0.01)
			}
		}
	}
	private begin(
		clips: PlacedClip[],
		arrangement: AudioArrangement,
		from: number,
		zero: number
	): Run {
		for (const run of this.runs) {
			this.finish(run, zero)
		}
		const { context, destination } = this.options
		const bus = context.createGain()
		if (from > LEAD) {
			// Fade in just ahead, so that a beat right at the start keeps its attack
			bus.gain.setValueAtTime(0, zero - LEAD)
			bus.gain.linearRampToValueAtTime(1, zero)
			from -= LEAD
			zero -= LEAD
		}
		bus.connect(destination)
		const run: Run = {
			arrangement,
			clips,
			from,
			zero,
			end: Infinity,
			bus,
			tracks: connectTracks(context, arrangement, bus, from, zero),
			started: new Set(),
			sounded: new Set(),
			nodes: new Set()
		}
		this.runs.push(run)
		return run
	}
	private finish(run: Run, at: number): void {
		if (at >= run.end) {
			return
		}
		run.end = at
		const { gain } = run.bus
		const fade = Math.max(this.options.context.currentTime, at - FADE)
		// Not begun yet, so it never will be
		if (at <= run.zero) {
			gain.cancelScheduledValues(0)
			gain.value = 0
		} else {
			gain.cancelScheduledValues(fade)
			gain.setValueAtTime(1, fade)
			gain.linearRampToValueAtTime(0, at)
		}
		for (const node of run.nodes) {
			node.stop(at)
		}
	}
	private between(
		clips: PlacedClip[],
		{ tracks, heard }: AudioArrangement,
		from: number,
		to: number
	): PlacedClip[] {
		// A DJ set holds both a recording and its stems; only one of them is needed
		return clips.filter(
			({ clip, track, end }) =>
				end > from &&
				clip.start < to &&
				!!tracks[track].recording === (heard === "recording")
		)
	}
	private async prepare({ clip }: PlacedClip, arrangement: AudioArrangement) {
		try {
			return await this.sounds!.clip(clip, arrangement)
		} catch (error) {
			this.dispatchEvent(
				new CustomEvent(EVENT_PROBLEM, { detail: { media: clip.media, error } })
			)
			return null
		}
	}
	private tick(): void {
		const now = this.options.context.currentTime
		this.runs = this.runs.filter((run) => {
			if (run.end + 0.05 < now) {
				run.bus.disconnect()
				return false
			}
			return true
		})
		const last = this.runs.at(-1)
		if (!last) {
			return
		}
		const region = this.region(last.arrangement)
		const repeats = region !== undefined && last.from < region[1]
		if (region && repeats) {
			const { arrangement, clips } = last
			let turn = last.zero + region[1] - last.from
			if (turn - now < PREPARE) {
				for (const entry of this.between(clips, arrangement, region[0], region[0] + 1)) {
					void this.prepare(entry, arrangement)
				}
			}
			while (turn - now < SCHEDULE) {
				const late = Math.max(0, now + 0.02 - turn)
				this.begin(clips, arrangement, region[0] + late, turn + late)
				turn += region[1] - region[0]
			}
		} else if (last.from + now - last.zero >= last.arrangement.duration + 0.1) {
			this.stop()
			this.dispatchEvent(new Event(EVENT_ENDED))
			return
		}
		for (const run of this.runs) {
			this.schedule(run)
		}
	}
	private schedule(run: Run): void {
		const { context } = this.options
		const { arrangement } = run
		const time = run.from + Math.max(0, context.currentTime - run.zero)
		const until = Math.min(time + PREPARE, run.from + run.end - run.zero)
		for (const entry of this.between(run.clips, arrangement, time, until)) {
			const ready = this.prepare(entry, arrangement)
			const { clip } = entry
			if (clip.start > time + SCHEDULE || run.started.has(entry)) {
				continue
			}
			run.started.add(entry)
			void ready.then((sound) => {
				const clock = context.currentTime
				if (
					!sound ||
					run.sounded.has(entry) ||
					run.end <= clock ||
					!this.runs.includes(run)
				) {
					return
				}
				const begin = run.zero + clip.start - run.from
				const when = Math.max(begin, run.zero, begin < clock ? clock + 0.02 : 0)
				const at = when - begin
				if (at >= clip.duration || when >= run.end) {
					return
				}
				const input = run.tracks[entry.track].input
				const node = startClip(context, clip, sound, input, at, when)
				if (!node) {
					return
				}
				if (when + clip.duration - at > run.end) {
					node.stop(run.end)
				}
				run.sounded.add(entry)
				run.nodes.add(node)
				node.addEventListener("ended", () => run.nodes.delete(node))
			})
		}
	}
}
