/** An arrangement of audio clips, for projects made of audio files rather than notes.
 * Times are seconds from bar one, and a clip can start before it.
 */
export interface AudioArrangement {
	title: string
	artist: string
	/** Ticks in a quarter note, for the tempo map */
	ppq: number
	bpm: number
	meter: { numerator: number; denominator: number }
	/** Pitch class the project is in, 0 for C, or null */
	key: number | null
	/** Each tempo holds until the next */
	tempos: ArrangementTempo[]
	/** Regions, and markers, which have no end */
	sections: ArrangementSection[]
	media: ArrangementMedia[]
	tracks: ArrangementTrack[]
	/** What the project held that is not here, in words */
	warnings: string[]
	duration: number
	/** Sample rate to play at, where the clips must join exactly */
	rate?: number
	/** A DJ set: every state the mixer was in. Its clips follow their decks, not a tempo. */
	booth?: BoothState[] | null
	/** Whether a DJ set plays its exact recording, or is rebuilt from its records' stems */
	heard?: "recording" | "stems"
	/** A recording on its own, whose tempo is not known */
	plain?: boolean
	/** Sample pads hit during a DJ set */
	hits?: { time: number; name: string }[]
}
export interface ArrangementSection {
	name: string
	start: number
	end: number | null
	title?: string
	artist?: string
	/** The deck a DJ set's record was on */
	side?: string
	bpm?: number
}
/** One state of a DJ mixer and its decks */
export interface BoothState {
	time: number
	routing: { position: number; curve: string; pins: [string, number][] }
	decks: {
		sliders: number[]
		kills: boolean[]
		keyLock: boolean
		transpose: number
		mix: Record<string, unknown>[]
		effects?: number[][]
	}[]
}
export interface ArrangementTempo {
	tick: number
	time: number
	bpm: number
}
/** A file that clips play. Its audio is not part of the arrangement. */
export interface ArrangementMedia {
	/** Where the project last had it, usually on another computer */
	path: string
	name: string
	duration: number
	/** One-shots keep their own speed; the others follow the project's tempo */
	type: "loop" | "oneshot" | "beatmapped"
	beats: number
	tempo: number
	/** Pitch class of the root note, or null */
	root: number | null
	/** Where a DJ booth's own store has it */
	source?: Record<string, unknown> & {
		url?: string
		stems?: string
		crate?: string
		own?: string
		recording?: unknown
	}
}
export interface ArrangementPoint {
	time: number
	value: number
	/** How it moves to the next point: 0 holds, 1 is straight, 2 fast, -2 slow and 4 smooth.
	 * Fades also have 3 and -3, faster and slower still.
	 */
	curve: number
}
export interface ArrangementClip {
	/** Index into the arrangement's media */
	media: number
	start: number
	duration: number
	/** Seconds into the file, in the file's own time */
	offset: number
	reversed: boolean
	/** Semitones */
	pitch: number
	gain: number
	fadeIn: number
	fadeOut: number
	/** Numbered as an envelope point's curve */
	curveIn: number
	curveOut: number
	/** A deck's path through its file: points of [seconds into the clip, seconds past the offset] */
	map?: [number, number][]
	/** The pitch follows the speed, as on a deck without key lock */
	varispeed?: boolean
	/** Played by hand, with a level for each point of the map */
	scratch?: boolean
	levels?: number[]
}
export interface ArrangementTrack {
	id: number
	name: string
	/** Folder the track is in, or empty */
	group: string
	/** Linear gain */
	volume: number
	/** -1 is left */
	pan: number
	mute: boolean
	solo: boolean
	volumeEnvelope: ArrangementPoint[] | null
	panEnvelope: ArrangementPoint[] | null
	clips: ArrangementClip[]
	/** The exact recording of a DJ set, heard in place of its other tracks */
	recording?: boolean
	/** Decibels for the bands, and -100 (low-pass) to 100 (high-pass) for the filter */
	eq?: Record<"high" | "mid" | "low" | "filter", ArrangementPoint[]>
	/** A stem's own level, ahead of its deck's, and its effects rack */
	stemEnvelope?: ArrangementPoint[]
	effects?: Record<"cut" | "delay" | "echo" | "space", ArrangementPoint[]>
}

export function tempoMap(tempos: ArrangementTempo[], ppq: number) {
	const at = (value: number, field: "tick" | "time") => {
		let low = 0,
			high = tempos.length
		while (low + 1 < high) {
			const middle = (low + high) >> 1
			if (tempos[middle][field] <= value) {
				low = middle
			} else {
				high = middle
			}
		}
		return tempos[low]
	}
	return {
		seconds(tick: number) {
			const tempo = at(tick, "tick")
			return tempo.time + ((tick - tempo.tick) / ppq) * (60 / tempo.bpm)
		},
		tick(seconds: number) {
			const tempo = at(seconds, "time")
			return tempo.tick + (((seconds - tempo.time) * tempo.bpm) / 60) * ppq
		},
		bpm: (seconds: number) => at(seconds, "time").bpm
	}
}

/** Seconds of the file to a beat, or 0. The stored tempo can disagree with the beat count, and
 * ACID follows the beats, except that a beatmapped file need not be a whole number of beats long.
 */
export function mediaBeatSeconds(media: ArrangementMedia): number {
	if (media.type === "loop" && media.beats && media.duration) {
		return media.duration / media.beats
	}
	if (media.tempo) {
		return 60 / media.tempo
	}
	return media.beats && media.duration ? media.duration / media.beats : 0
}

/** How a clip reads its file: points of [seconds into the clip, seconds of the file past the
 * offset], straight between them.
 */
export function clipTimeMap(
	clip: ArrangementClip,
	arrangement: Pick<AudioArrangement, "media" | "tempos" | "ppq">
): [number, number][] {
	if (clip.map) {
		return clip.map
	}
	const media = arrangement.media[clip.media]
	const beat = media.type === "oneshot" ? 0 : mediaBeatSeconds(media)
	if (!beat) {
		return [
			[0, 0],
			[clip.duration, clip.duration]
		]
	}
	const map = tempoMap(arrangement.tempos, arrangement.ppq)
	const first = map.tick(clip.start),
		end = clip.start + clip.duration
	const times = [
		clip.start,
		...arrangement.tempos
			.map((tempo) => tempo.time)
			.filter((time) => time > clip.start + 1e-6 && time < end - 1e-6),
		end
	]
	return times.map((time) => [
		time - clip.start,
		((map.tick(time) - first) / arrangement.ppq) * beat
	])
}

/** Read a clip's time map, straight between its points */
export function along(points: [number, number][], x: number): number {
	let i = 1
	while (i < points.length - 1 && points[i][0] < x) {
		i++
	}
	const [x0, y0] = points[i - 1],
		[x1, y1] = points[i]
	return x1 === x0 ? y0 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)
}

/** How far a curve has gone, 0 to 1, part way along it */
export function curveAt(kind: number, x: number): number {
	switch (kind) {
		case 0:
			return 0
		case 2:
			return Math.sin((x * Math.PI) / 2)
		case -2:
			return 1 - Math.cos((x * Math.PI) / 2)
		case 4:
			return x * x * (3 - 2 * x)
		case 3:
			return 1 - (1 - x) ** 4
		case -3:
			return x ** 4
		default:
			return x
	}
}

/** A clip's level at a time into it, from its gain and fades */
export function clipLevel(clip: ArrangementClip, at: number): number {
	let level = clip.gain
	if (at < clip.fadeIn) {
		level *= curveAt(clip.curveIn || 1, Math.max(0, at) / clip.fadeIn)
	}
	const left = clip.duration - at
	if (left < clip.fadeOut) {
		level *= 1 - curveAt(clip.curveOut || 1, 1 - Math.max(0, left) / clip.fadeOut)
	}
	return level
}

export function envelopeAt(
	points: ArrangementPoint[] | null | undefined,
	time: number,
	rest: number
): number {
	if (!points?.length) {
		return rest
	}
	let next = 0,
		end = points.length
	while (next < end) {
		const middle = (next + end) >> 1
		if (points[middle].time > time) {
			end = middle
		} else {
			next = middle + 1
		}
	}
	if (next === 0) {
		return points[0].value
	}
	if (next === points.length) {
		return points[next - 1].value
	}
	const a = points[next - 1],
		b = points[next]
	return a.value + (b.value - a.value) * curveAt(a.curve, (time - a.time) / (b.time - a.time))
}

/** Whether a track's mute and the others' solos let it through */
export const audible = (track: ArrangementTrack, tracks: ArrangementTrack[]) =>
	!track.mute && (track.solo || !tracks.some(({ solo }) => solo))

/** Whether a track sounds. A DJ set plays its exact recording or its rebuilt stems, never both. */
export function sounding(
	track: ArrangementTrack,
	{ heard, tracks }: Pick<AudioArrangement, "heard" | "tracks">
): boolean {
	const exact = heard === "recording"
	return track.recording ? exact : !exact && audible(track, tracks)
}

/** Whether two versions of an arrangement differ in nothing but their tracks' levels. Versions share
 * whatever an edit left alone, so this compares identities.
 */
export const sameContent = (a: AudioArrangement, b: AudioArrangement): boolean =>
	a === b ||
	(a.sections === b.sections &&
		a.tracks.length === b.tracks.length &&
		a.tracks.every((track, index) => {
			const other = b.tracks[index]
			return (
				track.name === other.name &&
				track.clips === other.clips &&
				track.volumeEnvelope === other.volumeEnvelope &&
				track.panEnvelope === other.panEnvelope &&
				track.stemEnvelope === other.stemEnvelope &&
				track.eq === other.eq &&
				track.effects === other.effects
			)
		}))

export function barsAndBeats(arrangement: AudioArrangement, seconds: number): string {
	const { numerator, denominator } = arrangement.meter
	const quarters = tempoMap(arrangement.tempos, arrangement.ppq).tick(seconds) / arrangement.ppq
	const beat = quarters * (denominator / 4) + 1e-6
	const inBar = ((beat % numerator) + numerator) % numerator
	return `${Math.floor(beat / numerator) + 1}.${Math.floor(inBar) + 1}`
}

/** Whether an arrangement can be moved to another tempo. DJ sets follow their decks instead,
 * and the tempo of a plain recording is not known.
 */
export const canRetempo = (arrangement: AudioArrangement) =>
	!arrangement.booth && !arrangement.plain

/** The arrangement at one tempo throughout. Everything keeps its place in beats: loops and
 * beatmapped files change length to stay on the beat, and one-shots play as they are.
 */
export function retempo(arrangement: AudioArrangement, bpm: number): AudioArrangement {
	if (!canRetempo(arrangement)) {
		return arrangement
	}
	const { tempos, ppq, media } = arrangement
	if (tempos.length === 1 && tempos[0].bpm === bpm && !tempos[0].tick && !tempos[0].time) {
		return arrangement
	}
	const before = tempoMap(tempos, ppq)
	const move = (time: number) => ((before.tick(time) / ppq) * 60) / bpm
	const envelope = (points: ArrangementPoint[] | null) =>
		points && points.map((point) => ({ ...point, time: move(point.time) }))
	/** A clip that brings its own speed keeps it in beats, changing where the tempo did */
	const moveMap = ({ map, start }: ArrangementClip, moved: number): [number, number][] => {
		const end = map!.at(-1)![0]
		const changes = tempos
			.map((tempo) => tempo.time - start)
			.filter((at) => at > 1e-6 && at < end - 1e-6 && !map!.some(([x]) => x === at))
			.map((at): [number, number] => [at, along(map!, at)])
		return [...map!, ...changes]
			.sort(([a], [b]) => a - b)
			.map(([x, y]) => [move(start + x) - moved, y])
	}
	let duration = move(arrangement.duration)
	const tracks = arrangement.tracks.map((track) => ({
		...track,
		volumeEnvelope: envelope(track.volumeEnvelope),
		panEnvelope: envelope(track.panEnvelope),
		clips: track.clips.map((clip) => {
			const start = move(clip.start)
			const free =
				media[clip.media].type === "oneshot" || !mediaBeatSeconds(media[clip.media])
			const length = free ? clip.duration : move(clip.start + clip.duration) - start
			const scale = length / clip.duration || 1
			duration = Math.max(duration, start + length)
			const map = clip.map && !free ? moveMap(clip, start) : clip.map
			return {
				...clip,
				...(map && { map }),
				start,
				duration: length,
				fadeIn: clip.fadeIn * scale,
				fadeOut: clip.fadeOut * scale
			}
		})
	}))
	return {
		...arrangement,
		bpm,
		tempos: [{ tick: 0, time: 0, bpm }],
		sections: arrangement.sections.map((section) => ({
			...section,
			start: move(section.start),
			end: section.end === null ? null : move(section.end)
		})),
		tracks,
		duration
	}
}

const plainName = (name: string) =>
	name
		.toLowerCase()
		.replace(/\.\w{2,5}$/, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim()
const pathParts = (path: string) => path.toLowerCase().split(/[\\/]/).reverse()

/** Pair media with the files supplied. Exact names win, then names that differ only in
 * punctuation or extension. Between equals, prefer the one whose folders match the most.
 */
export function matchMedia<T extends { name: string; webkitRelativePath?: string }>(
	media: Pick<ArrangementMedia, "path" | "name">[],
	files: T[]
): (T | undefined)[] {
	const entries = files.map((file) => {
		const path = pathParts(file.webkitRelativePath || file.name)
		return { file, path, plain: plainName(path[0]) }
	})
	return media.map((item) => {
		const wanted = pathParts(item.path),
			plain = plainName(item.name)
		let best: T | undefined,
			score = 0
		for (const entry of entries) {
			let points = 0
			if (entry.path[0] === wanted[0]) {
				points = 2
				while (
					points - 1 < wanted.length &&
					wanted[points - 1] === entry.path[points - 1]
				) {
					points++
				}
			} else if (plain && entry.plain === plain) {
				points = 1
			}
			if (points > score) {
				best = entry.file
				score = points
			}
		}
		return best
	})
}
