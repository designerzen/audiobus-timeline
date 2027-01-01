/** The audio graph for an arrangement, the same live and offline */
import {
	along,
	clipLevel,
	curveAt,
	envelopeAt,
	sounding,
	type ArrangementClip,
	type ArrangementPoint,
	type ArrangementTrack,
	type AudioArrangement
} from "./arrangement.ts"
import type { ClipSound } from "./sounds.ts"

export interface TrackNodes {
	input: GainNode
	fader: GainNode
	pan: StereoPannerNode
	/** Listens to the track, once someone asks how loud it is */
	meter?: AnalyserNode
}

/** Automate a parameter with an envelope, from a time in the arrangement on */
function automate(
	param: AudioParam,
	points: ArrangementPoint[] | null | undefined,
	rest: number,
	from: number,
	when: number
): void {
	param.setValueAtTime(envelopeAt(points, from, rest), when)
	if (!points) {
		return
	}
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1],
			b = points[i]
		if (b.time <= from) {
			continue
		}
		if (a.curve === 0) {
			param.setValueAtTime(b.value, when + b.time - from)
			continue
		}
		const steps = a.curve === 1 ? 1 : 12
		for (let step = 1; step <= steps; step++) {
			const time = a.time + ((b.time - a.time) * step) / steps
			if (time > from) {
				param.linearRampToValueAtTime(
					a.value + (b.value - a.value) * curveAt(a.curve, step / steps),
					when + time - from
				)
			}
		}
	}
}

/** A deck's tone controls, as a DJ mixer builds them. Each is left out if it was never touched. */
function connectTone(
	context: BaseAudioContext,
	eq: NonNullable<ArrangementTrack["eq"]>,
	input: AudioNode,
	from: number,
	when: number
): AudioNode {
	let tail = input
	const add = (type: BiquadFilterType, frequency: number, q?: number) => {
		const filter = context.createBiquadFilter()
		filter.type = type
		filter.frequency.value = frequency
		if (q) {
			filter.Q.value = q
		}
		tail.connect(filter)
		tail = filter
		return filter
	}
	const bands = [
		["high", "highshelf", 4500],
		["mid", "peaking", 1000],
		["low", "lowshelf", 250]
	] as const
	for (const [name, type, frequency] of bands) {
		if (eq[name]?.some(({ value }) => value)) {
			automate(add(type, frequency).gain, eq[name], 0, from, when)
		}
	}
	const top = context.sampleRate * 0.45
	const sweep = (type: BiquadFilterType, sign: number, hertz: (amount: number) => number) => {
		if (!eq.filter?.some(({ value }) => value * sign > 0)) {
			return
		}
		const points = eq.filter.map((point) => ({
			...point,
			value: hertz(Math.max(0, point.value * sign) / 100)
		}))
		automate(add(type, points[0].value, 1.6).frequency, points, points[0].value, from, when)
	}
	sweep("lowpass", -1, (t) => Math.min(top, t ? 90 * 200 ** (1 - t) : top))
	sweep("highpass", 1, (t) => (t ? 35 * (9000 / 35) ** t : 5))
	return tail
}

const rooms = new WeakMap<BaseAudioContext, AudioBuffer>()
/** A room: noise dying away over a second and a half */
function roomOf(context: BaseAudioContext): AudioBuffer {
	let room = rooms.get(context)
	if (!room) {
		room = context.createBuffer(2, context.sampleRate * 1.5, context.sampleRate)
		for (let channel = 0; channel < 2; channel++) {
			const data = room.getChannelData(channel)
			for (let i = 0; i < data.length; i++) {
				data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3
			}
		}
		rooms.set(context, room)
	}
	return room
}

/** A stem's own level and its effects rack, as a DJ booth builds them */
function connectEffects(
	context: BaseAudioContext,
	{ stemEnvelope, effects }: ArrangementTrack,
	input: AudioNode,
	from: number,
	when: number
): AudioNode {
	if (!stemEnvelope) {
		return input
	}
	const level = context.createGain()
	automate(level.gain, stemEnvelope, 1, from, when)
	input.connect(level)
	type Name = keyof NonNullable<typeof effects>
	const used = (name: Name, rest: number) =>
		effects?.[name]?.some(({ value }) => value !== rest) ?? false
	if (!used("cut", 100) && !used("echo", 0) && !used("space", 0)) {
		return level
	}
	const follow = (param: AudioParam, name: Name, rest: number, of: (value: number) => number) =>
		automate(
			param,
			effects?.[name]?.map((point) => ({ ...point, value: of(point.value) })),
			of(rest),
			from,
			when
		)
	const { sampleRate } = context
	const filter = context.createBiquadFilter(),
		out = context.createGain()
	follow(filter.frequency, "cut", 100, (value) => 80 * (sampleRate / 160) ** (value / 100))
	level.connect(filter).connect(out)
	if (used("echo", 0)) {
		const delay = context.createDelay(),
			send = context.createGain()
		follow(delay.delayTime, "delay", 0, (value) => value)
		follow(send.gain, "echo", 0, (value) => value / 100)
		filter.connect(delay).connect(send).connect(out)
	}
	if (used("space", 0)) {
		const room = context.createConvolver(),
			wet = context.createGain()
		room.buffer = roomOf(context)
		follow(wet.gain, "space", 0, (value) => value / 100)
		filter.connect(room).connect(wet).connect(out)
	}
	return out
}

/** Build every track, with its automation running from a time in the arrangement */
export function connectTracks(
	context: BaseAudioContext,
	arrangement: AudioArrangement,
	destination: AudioNode,
	from: number,
	when: number
): TrackNodes[] {
	let bus = destination
	if (arrangement.booth) {
		// The booth's limiter. A recording has already been through it.
		const limiter = context.createDynamicsCompressor()
		limiter.threshold.value = -4
		limiter.knee.value = 4
		limiter.connect(destination)
		bus = limiter
	}
	return arrangement.tracks.map((track) => {
		const input = context.createGain()
		// The panner turns mono down 3 dB, so give it stereo
		input.channelCount = 2
		input.channelCountMode = "explicit"
		const envelope = context.createGain(),
			pan = context.createStereoPanner(),
			fader = context.createGain()
		const own = connectEffects(context, track, input, from, when)
		const toned = track.eq ? connectTone(context, track.eq, own, from, when) : own
		toned.connect(envelope).connect(pan)
		if (track.panEnvelope) {
			const envelopePan = context.createStereoPanner()
			automate(envelopePan.pan, track.panEnvelope, 0, from, when)
			pan.connect(envelopePan).connect(fader)
		} else {
			pan.connect(fader)
		}
		fader.connect(track.recording ? destination : bus)
		pan.pan.value = track.pan
		fader.gain.value = sounding(track, arrangement) ? track.volume : 0
		automate(envelope.gain, track.volumeEnvelope, 1, from, when)
		return { input, fader, pan }
	})
}

/** Start a clip `at` seconds into it. Returns nothing if its file has run out by then. */
export function startClip(
	context: BaseAudioContext,
	clip: ArrangementClip,
	sound: ClipSound,
	destination: AudioNode,
	at: number,
	when: number
): AudioBufferSourceNode | undefined {
	// On a whole sample, so that a recording's pieces join up
	when = Math.round(when * context.sampleRate) / context.sampleRate
	const source = context.createBufferSource()
	source.buffer = sound.buffer
	let offset: number
	if (sound.map) {
		// As on a deck without key lock, the pitch follows the speed. The rate can only change
		// every 128 samples, so move each change to the nearest such step and set the rate that
		// arrives at the right place.
		const step = 128 / context.sampleRate
		let from = at,
			read = along(sound.map, at),
			first = true
		offset = sound.offset + read
		for (const [end, to] of sound.map) {
			const last = end === clip.duration
			const until = last ? end : Math.round((when + end - at) / step) * step - when + at
			if (until <= from + 1e-6) {
				continue
			}
			const next = last ? to : along(sound.map, until)
			const rate = (next - read) / (until - from)
			if (first) {
				source.playbackRate.value = rate
			} else {
				source.playbackRate.setValueAtTime(
					rate,
					when + from - at - 0.25 / context.sampleRate
				)
			}
			from = until
			read = next
			first = false
		}
	} else {
		source.playbackRate.value = sound.rate
		offset = sound.offset + at * sound.rate
	}
	if (sound.loopEnd) {
		source.loop = true
		source.loopEnd = sound.loopEnd
		offset = ((offset % sound.loopEnd) + sound.loopEnd) % sound.loopEnd
	} else if (offset >= sound.buffer.duration) {
		return undefined
	}
	const gain = context.createGain()
	gain.gain.setValueAtTime(clipLevel(clip, at), when)
	const fade = (start: number, end: number) => {
		if (end <= at || end <= start) {
			return
		}
		const first = Math.max(at, start)
		gain.gain.setValueAtTime(clipLevel(clip, first), when + first - at)
		for (let i = 1; i <= 16; i++) {
			const time = first + ((end - first) * i) / 16
			gain.gain.linearRampToValueAtTime(clipLevel(clip, time), when + time - at)
		}
	}
	fade(0, clip.fadeIn)
	fade(Math.max(clip.duration - clip.fadeOut, clip.fadeIn), clip.duration)
	source.connect(gain).connect(destination)
	source.start(when, Math.max(0, offset))
	source.stop(when + clip.duration - at)
	source.onended = () => gain.disconnect()
	return source
}

export interface PlacedClip {
	clip: ArrangementClip
	track: number
	end: number
}
/** Every clip, in the order they start */
export const placeClips = ({ tracks }: AudioArrangement): PlacedClip[] =>
	tracks
		.flatMap(({ clips }, track) =>
			clips.map((clip) => ({ clip, track, end: clip.start + clip.duration }))
		)
		.sort((a, b) => a.clip.start - b.clip.start)
