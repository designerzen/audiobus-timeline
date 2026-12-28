/** Reads the audio in a REAPER project. What its fields mean, and how that was found, is in FORMAT.md. */
import {
	along,
	type ArrangementClip,
	type ArrangementMedia,
	type ArrangementPoint,
	type ArrangementSection,
	type ArrangementTempo,
	type ArrangementTrack,
	type AudioArrangement
} from "../arrangement.ts"
import {
	parseReaperProject,
	reaperChunks,
	reaperField,
	reaperLines,
	reaperNumber,
	type ReaperChunk
} from "./chunks.ts"
import { envelopePoints, fadeCurve, multiplyEnvelopes } from "./curves.ts"

const PPQ = 960
const MAX_CLIPS = 100_000
/** Sources that are not files of audio */
const NOT_AUDIO = "MIDI|MIDIPOOL|RPP_PROJECT|CLICK|LTC|EMPTY|SECTION|VIDEOEFFECT"
const AUDIO_SOURCE = new RegExp(`^\\s*<SOURCE (?!(?:${NOT_AUDIO})\\b)\\w`, "m")

/** Whether a project's text has audio items, without reading the rest of it */
export const hasReaperAudio = (text: string) => AUDIO_SOURCE.test(text)
export const hasReaperMidi = (text: string) => /^\s*<SOURCE MIDI\b/m.test(text)

export interface ReaperReadOptions {
	/** Seconds of audio in a file the project names, where that is known */
	lengthOf?(path: string): number | undefined
}

const number = (fields: string[], index: number, rest: number) => {
	const value = Number(fields[index])
	return fields[index] !== undefined && Number.isFinite(value) ? value : rest
}
const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`

function readTempos(project: ReaperChunk): {
	tempos: ArrangementTempo[]
	meter: AudioArrangement["meter"]
	meters: number
} {
	const first = reaperField(project, "TEMPO")
	const meter = { numerator: number(first, 1, 4), denominator: number(first, 2, 4) }
	const bpmOf = (value: number) => {
		if (!(value > 0 && value <= 10_000)) {
			throw new Error("This REAPER project has a tempo that cannot be read")
		}
		return value
	}
	let meters = 0
	const points = reaperChunks(project, "TEMPOENVEX")
		.flatMap((envelope) => reaperLines(envelope, "PT"))
		.map((line) => {
			const signature = number(line, 4, 0)
			if (signature > 0) {
				const next = { numerator: signature & 0xffff, denominator: signature >>> 16 }
				if (next.numerator && next.denominator) {
					if (reaperNumber(line[1]) <= 0) {
						Object.assign(meter, next)
					} else if (
						next.numerator !== meter.numerator ||
						next.denominator !== meter.denominator
					) {
						meters++
					}
				}
			}
			return {
				time: Math.max(0, reaperNumber(line[1])),
				bpm: bpmOf(reaperNumber(line[2])),
				ramp: number(line, 3, 1) === 0
			}
		})
		.sort((a, b) => a.time - b.time)
	if (!points.length || points[0].time > 0) {
		points.unshift({ time: 0, bpm: bpmOf(number(first, 0, 120)), ramp: false })
	}
	const tempos: ArrangementTempo[] = []
	let tick = 0
	for (const [index, { time, bpm, ramp }] of points.entries()) {
		const next = points[index + 1]
		const length = next ? next.time - time : 0
		if (next && length <= 0) {
			continue
		}
		// A ramp becomes a step for each beat, which leaves every step on its beat
		const beats = next ? (((bpm + next.bpm) / 2) * length) / 60 : 0
		const steps =
			ramp && next && next.bpm !== bpm ? Math.min(256, Math.max(2, Math.ceil(beats))) : 1
		for (let step = 0; step < steps; step++) {
			const held = steps === 1 ? bpm : bpm + ((next.bpm - bpm) * (step + 0.5)) / steps
			tempos.push({ tick, time: time + (length * step) / steps, bpm: held })
			tick += (((length / steps) * held) / 60) * PPQ
		}
	}
	return { tempos, meter, meters }
}

function readSections(project: ReaperChunk): ArrangementSection[] {
	const sections: ArrangementSection[] = []
	const open = new Map<string, ArrangementSection>()
	for (const [, id, position, name = "", flags = "0"] of reaperLines(project, "MARKER")) {
		const time = reaperNumber(position)
		const region = (Number(flags) & 1) === 1
		const started = region ? open.get(id) : undefined
		if (started) {
			started.end = time
			open.delete(id)
			continue
		}
		const section = {
			name: name || `${region ? "Region" : "Marker"} ${id}`,
			start: time,
			end: null
		}
		sections.push(section)
		if (region) {
			open.set(id, section)
		}
	}
	return sections.sort((a, b) => a.start - b.start)
}

function readEnvelopes(chunk: ReaperChunk, tags: string[], volume = false): ArrangementPoint[][] {
	return tags
		.flatMap((tag) => reaperChunks(chunk, tag))
		.filter((envelope) => reaperField(envelope, "ACT")[0] !== "0")
		.map((envelope) => {
			const points = reaperLines(envelope, "PT").map((line) => ({
				time: reaperNumber(line[1]),
				value: reaperNumber(line[2]),
				shape: number(line, 3, 0),
				tension: number(line, 7, 0)
			}))
			points.sort((a, b) => a.time - b.time)
			return envelopePoints(points, volume && reaperField(envelope, "VOLTYPE")[0] === "1")
		})
		.filter((points) => points.length)
}

/** An item's takes, each with the fields that are its own */
function readTakes(item: ReaperChunk): { fields: ReaperChunk; first: boolean }[] {
	const takes: { fields: ReaperChunk; first: boolean; chosen: boolean }[] = [
		{ fields: { ...item, entries: [] }, first: true, chosen: false }
	]
	for (const entry of item.entries) {
		if (Array.isArray(entry) && entry[0] === "TAKE") {
			takes.push({
				fields: { ...item, entries: [] },
				first: false,
				chosen: entry.includes("SEL")
			})
		} else {
			takes.at(-1)!.fields.entries.push(entry)
		}
	}
	if (reaperField(item, "ALLTAKES")[0] === "1") {
		return takes
	}
	return [takes.find(({ chosen }) => chosen) ?? takes[0]]
}

/** The part of a clip from one time into it to another */
function slice(clip: ArrangementClip, from: number, to: number): ArrangementClip {
	const map = clip.map ?? [
		[0, 0],
		[clip.duration, clip.duration]
	]
	const skipped = along(map, from)
	return {
		...clip,
		start: clip.start + from,
		duration: to - from,
		offset: clip.offset + skipped,
		fadeIn: from > 0 ? 0 : Math.min(clip.fadeIn, to),
		fadeOut: to < clip.duration ? 0 : Math.min(clip.fadeOut, to - from),
		map: clip.map && [
			[0, 0],
			...map
				.filter(([x]) => x > from + 1e-9 && x < to - 1e-9)
				.map(([x, y]): [number, number] => [x - from, y - skipped]),
			[to - from, along(map, to) - skipped]
		]
	}
}

interface Placed {
	clip: ArrangementClip
	/** It fades in over the end of the item before */
	crossed: boolean
}
/** Leave out what a later item covers, as projects do that do not mix items which overlap */
function uncover(items: Placed[], mode: number): ArrangementClip[] {
	items.sort((a, b) => a.clip.start - b.clip.start)
	return items.flatMap(({ clip }, index) => {
		const end = clip.start + clip.duration
		const left: ArrangementClip[] = []
		let from = 0
		for (let i = index + 1; i < items.length && items[i].clip.start < end; i++) {
			const over = items[i].clip
			const last = over.start + over.duration
			if (last > end + 1e-9 && (mode !== 2 || items[i].crossed)) {
				continue
			}
			if (over.start - clip.start > from + 1e-6) {
				left.push(slice(clip, from, over.start - clip.start))
			}
			from = Math.max(from, Math.min(last, end) - clip.start)
		}
		if (clip.duration - from > 1e-6) {
			left.push(from ? slice(clip, from, clip.duration) : clip)
		}
		return left
	})
}

/** A stretch marker's slope changes the speed evenly between it and the next marker */
function readStretch(take: ReaperChunk): [number, number][] {
	const markers = reaperLines(take, "SM")
		.flatMap((line) => line.slice(1).join(" ").split("+"))
		.map((text) => text.trim().split(/\s+/).map(Number))
		.filter(([at, source]) => Number.isFinite(at) && Number.isFinite(source))
		.sort(([a], [b]) => a - b)
	return markers.flatMap(([at, source, slope = 0], i): [number, number][] => {
		const next = markers[i + 1]
		if (!next || !slope) {
			return [[at, source]]
		}
		return Array.from({ length: 8 }, (_, step) => {
			const x = step / 8
			return [
				at + (next[0] - at) * x,
				source + (next[1] - source) * ((1 - slope) * x + slope * x * x)
			]
		})
	})
}

/** Read a REAPER project's audio items as clips on a timeline */
export function parseReaperArrangement(
	text: string,
	name: string,
	{ lengthOf }: ReaperReadOptions = {}
): AudioArrangement {
	const project = parseReaperProject(text)
	const { tempos, meter, meters } = readTempos(project)
	const { bpm } = tempos[0]
	const media: ArrangementMedia[] = []
	const known = new Map<string, number>()
	const left = {
		midi: 0,
		other: 0,
		effects: 0,
		sends: 0,
		pans: 0,
		envelopes: 0,
		channels: 0,
		guessed: 0
	}

	const useMedia = (path: string, loop: boolean, follow: boolean): number => {
		const key = [path, loop, follow].join("|")
		let index = known.get(key)
		if (index === undefined) {
			index = media.length
			known.set(key, index)
			media.push({
				path,
				name: path.split(/[\\/]/).pop()!,
				duration: lengthOf?.(path) ?? 0,
				type: loop ? "loop" : follow ? "beatmapped" : "oneshot",
				beats: 0,
				// Its clips carry their own speeds, so this only says that they keep to the tempo
				tempo: follow ? bpm : 0,
				root: null
			})
		}
		return index
	}

	const readClips = (item: ReaperChunk, follow: boolean, sign: number): ArrangementClip[] => {
		const position = reaperNumber(reaperField(item, "POSITION")[0], 0),
			length = reaperNumber(reaperField(item, "LENGTH")[0], 0)
		if (reaperField(item, "MUTE")[0] === "1" || !(length > 0)) {
			return []
		}
		const loops = reaperField(item, "LOOP")[0] === "1"
		const fade = (tag: string, out: boolean) => {
			const fields = reaperField(item, tag)
			const automatic = number(fields, 2, 0)
			return {
				time: Math.min(
					length,
					Math.max(0, automatic > 0 ? automatic : number(fields, 1, 0))
				),
				curve: fadeCurve(number(fields, 0, 0), number(fields, 5, 0), out)
			}
		}
		const fadeIn = fade("FADEIN", false),
			fadeOut = fade("FADEOUT", true)
		return readTakes(item).flatMap(({ fields: take, first }): ArrangementClip[] => {
			let source = reaperChunks(take, "SOURCE")[0]
			if (!source) {
				return []
			}
			let section: { start: number; length: number } | undefined,
				reversed = false
			if (source.args[0] === "SECTION") {
				const mode = number(reaperField(source, "MODE"), 0, 0)
				reversed = (mode & 2) === 2
				if (!(mode & 1)) {
					section = {
						start: number(reaperField(source, "STARTPOS"), 0, 0),
						length: number(reaperField(source, "LENGTH"), 0, 0)
					}
				}
				source = reaperChunks(source, "SOURCE")[0] ?? source
			}
			const kind = source.args[0] ?? "",
				path = reaperField(source, "FILE")[0]
			if (!path || new RegExp(`^(?:${NOT_AUDIO})$`).test(kind)) {
				left[kind.startsWith("MIDI") ? "midi" : "other"]++
				return []
			}

			const levels = first ? reaperField(item, "VOLPAN") : reaperField(take, "TAKEVOLPAN")
			const gain =
				sign * number(reaperField(item, "VOLPAN"), 0, 1) * number(levels, first ? 2 : 1, 1)
			if (number(levels, first ? 1 : 0, 0)) {
				left.pans++
			}
			left.envelopes += ["VOLENV", "PANENV", "MUTEENV", "PITCHENV"].filter((tag) =>
				reaperChunks(take, tag).some((one) => reaperField(one, "ACT")[0] !== "0")
			).length
			left.effects += countEffects(take, "TAKEFX")
			if (number(reaperField(take, "CHANMODE"), 0, 0)) {
				left.channels++
			}

			const speed = reaperField(take, "PLAYRATE")
			const rate = number(speed, 0, 1)
			if (!(rate > 0 && rate <= 1000)) {
				throw new Error("This REAPER project has a play rate that cannot be read")
			}
			let pitch = number(speed, 2, 0),
				varispeed = speed[1] === "0" && Math.abs(rate - 1) > 1e-9
			const markers = readStretch(take)
			if (varispeed && (pitch || markers.length)) {
				// Its pitch cannot simply follow its speed, so say what the pitch comes to
				pitch += 12 * Math.log2(rate)
				varispeed = false
			}
			let offset = number(reaperField(take, "SOFFS"), 0, 0),
				start = position,
				duration = length
			let map: [number, number][] | undefined
			if (markers.length) {
				const last = markers.at(-1)!
				const points: [number, number][] = [
					[markers[0][0] - 1e6, markers[0][1] - 1e6],
					...markers,
					[last[0] + 1e6, last[1] + 1e6]
				]
				offset = along(points, 0)
				const end = length * rate
				map = [
					[0, 0],
					...markers
						.filter(([at]) => at > 1e-9 && at < end - 1e-9)
						.map(([at, to]): [number, number] => [at / rate, to - offset]),
					[length, along(points, end) - offset]
				]
			} else if (offset < 0 && !loops) {
				// Silence until the file starts
				start -= offset / rate
				duration += offset / rate
				offset = 0
			}
			if (section && !loops && !markers.length) {
				duration = Math.min(duration, (section.length - offset) / rate)
			}
			if (!(duration > 0)) {
				return []
			}
			const whole = lengthOf?.(path)
			if (section && reversed && whole === undefined) {
				left.guessed++
			}
			// Where the section begins, in the file as it is played
			const base = !section
				? 0
				: reversed
					? Math.max(0, (whole ?? section.start + section.length) - section.start) -
						section.length
					: section.start
			const wraps = loops && !section
			const clip: ArrangementClip = {
				media: useMedia(path, wraps, follow),
				start,
				duration,
				offset: base + offset,
				reversed,
				pitch,
				gain,
				fadeIn: start > position ? 0 : fadeIn.time,
				fadeOut: duration < length && start === position ? 0 : fadeOut.time,
				curveIn: fadeIn.curve,
				curveOut: fadeOut.curve
			}
			if (map || follow || wraps || rate !== 1) {
				clip.map = map ?? [
					[0, 0],
					[duration, duration * rate]
				]
			}
			if (varispeed) {
				clip.varispeed = true
			}
			const turn = section && loops && !map ? section.length / rate : 0
			if (turn < 1e-3) {
				return [clip]
			}
			// A section repeats within the file, so each time round is a clip
			const pieces: ArrangementClip[] = []
			let into = (((offset / rate) % turn) + turn) % turn
			for (let from = 0; from < duration - 1e-6 && pieces.length < MAX_CLIPS;) {
				const to = Math.min(duration, from + turn - into)
				const piece = slice(clip, from, to)
				pieces.push({ ...piece, offset: base + into * rate })
				from = to
				into = 0
			}
			return pieces
		})
	}

	interface Folder {
		name: string
		volume: number
		pan: number
		mute: boolean
		solo: boolean
		envelopes: ArrangementPoint[][]
		pans: ArrangementPoint[][]
	}
	const sources = reaperChunks(project, "TRACK")
	// Tracks that others receive, which are heard even if they do not reach the master themselves
	const sent = new Set(
		sources.flatMap((track) => reaperLines(track, "AUXRECV").map((line) => Number(line[1])))
	)
	const lock = number(reaperField(project, "TIMELOCKMODE"), 0, 1)
	const itemMix = number(reaperField(project, "ITEMMIX"), 0, 1)
	const masterVolume = reaperField(project, "MASTER_VOLUME")
	const master: Folder = {
		name: "",
		volume: number(masterVolume, 0, 1),
		pan: number(masterVolume, 1, 0),
		mute: false,
		solo: false,
		envelopes: readEnvelopes(project, ["MASTERVOLENV", "MASTERVOLENV2", "MASTERVOLENV3"], true),
		pans: readEnvelopes(project, ["MASTERPANENV", "MASTERPANENV2"])
	}
	left.effects += countEffects(project, "MASTERFXLIST")
	const folders: Folder[] = [master]
	const tracks: ArrangementTrack[] = []
	let total = 0
	for (const [index, track] of sources.entries()) {
		const levels = reaperField(track, "VOLPAN"),
			silence = reaperField(track, "MUTESOLO")
		const own: Folder = {
			name: reaperField(track, "NAME")[0] || `Track ${index + 1}`,
			volume: number(levels, 0, 1),
			pan: number(levels, 1, 0),
			mute:
				silence[0] === "1" ||
				(reaperField(track, "MAINSEND")[0] === "0" && !sent.has(index)),
			solo: number(silence, 1, 0) !== 0,
			envelopes: [
				...readEnvelopes(track, ["VOLENV", "VOLENV2", "VOLENV3"], true),
				...readEnvelopes(track, ["MUTEENV"])
			],
			pans: readEnvelopes(track, ["PANENV", "PANENV2"])
		}
		left.effects += countEffects(track, "FXCHAIN")
		left.sends += reaperLines(track, "AUXRECV").length

		const lock1 = number(reaperField(track, "BEAT"), 0, -1)
		const lanes =
			reaperField(track, "FREEMODE")[0] === "2" ? reaperField(track, "LANESOLO") : []
		const laneCount = number(reaperField(track, "ITEMLANES"), 0, 1)
		const sign = reaperField(track, "IPHASE")[0] === "1" ? -1 : 1
		const items: Placed[] = []
		for (const item of reaperChunks(track, "ITEM")) {
			if (lanes.length) {
				const lane = Math.round(number(reaperField(item, "YPOS"), 0, 0) * laneCount)
				if (lane > 31 || !((Number(lanes[0]) >>> lane) & 1)) {
					continue
				}
			}
			const lock2 = number(reaperField(item, "BEAT"), 0, -1)
			const follow = (lock2 >= 0 ? lock2 : lock1 >= 0 ? lock1 : lock) === 1
			const crossed = number(reaperField(item, "FADEIN"), 2, 0) > 0
			for (const clip of readClips(item, follow, sign)) {
				items.push({ clip, crossed })
			}
		}
		const clips = itemMix === 1 ? items.map(({ clip }) => clip) : uncover(items, itemMix)
		total += clips.length
		if (total > MAX_CLIPS) {
			throw new Error(`This REAPER project has more than ${MAX_CLIPS} clips`)
		}
		if (clips.length) {
			const chain = [own, ...folders]
			const pans = chain.map(({ pan }) => pan).filter(Boolean)
			const panEnvelopes = chain.flatMap(({ pans: held }) => held)
			// One pan can be taken from any of them, but they do not add up
			left.pans += Math.max(0, pans.length - 1) + Math.max(0, panEnvelopes.length - 1)
			const turned = panEnvelopes[0]?.map((point) => ({ ...point, value: 0 - point.value }))
			tracks.push({
				id: index + 1,
				name: own.name,
				group: folders
					.slice(1)
					.map((folder) => folder.name)
					.join(" / "),
				volume: chain.reduce((product, { volume }) => product * volume, 1),
				pan: Math.min(1, Math.max(-1, pans[0] ?? 0)),
				mute: chain.some(({ mute }) => mute),
				solo: chain.some(({ solo }) => solo),
				volumeEnvelope: multiplyEnvelopes(chain.flatMap(({ envelopes }) => envelopes)),
				panEnvelope: turned ?? null,
				clips: clips.sort((a, b) => a.start - b.start)
			})
		}

		const [bus, depth] = reaperField(track, "ISBUS").map(Number)
		if (bus === 1) {
			folders.push(own)
		} else if (bus === 2) {
			folders.splice(Math.max(1, folders.length + Math.min(0, depth || 0)))
		}
	}
	if (!tracks.length) {
		throw new Error(
			left.midi
				? "This REAPER project only has MIDI items, which a timeline of audio cannot play"
				: "This REAPER project has no audio items"
		)
	}

	const warnings: string[] = []
	const warn = (many: number, words: (many: number) => string) => {
		if (many) {
			warnings.push(words(many))
		}
	}
	warn(left.midi, (n) => `${count(n, "MIDI item")} left out of this timeline`)
	warn(left.other, (n) => `${count(n, "item")} left out, as they are not audio files`)
	warn(left.effects, (n) => `${count(n, "effect")} left out: render them in REAPER to hear them`)
	warn(left.sends, (n) => `${count(n, "send")} between tracks left out`)
	warn(left.pans, (n) => `${count(n, "pan setting")} on items or folders left out`)
	warn(left.envelopes, (n) => `${count(n, "item envelope")} left out`)
	warn(
		left.channels,
		(n) => `${count(n, "item")} played in stereo, not by one channel or swapped`
	)
	warn(
		left.guessed,
		(n) => `Check ${count(n, "reversed section")}: add the audio, then open it again`
	)
	warn(meters, () => `Bars are counted in ${meter.numerator}/${meter.denominator} throughout`)
	if (Math.abs(number(reaperField(project, "PLAYRATE"), 0, 1) - 1) > 1e-9) {
		warnings.push("The project's own play rate is left out, so it plays at its normal speed")
	}
	return {
		title: reaperField(project, "TITLE")[0] || name.replace(/\.rpp(-bak)?$/i, ""),
		artist: reaperField(project, "AUTHOR")[0] || "",
		ppq: PPQ,
		bpm,
		meter,
		key: null,
		tempos,
		sections: readSections(project),
		media,
		tracks,
		warnings,
		duration: tracks.reduce(
			(end, { clips }) =>
				clips.reduce((last, clip) => Math.max(last, clip.start + clip.duration), end),
			0
		)
	}
}

function countEffects(chunk: ReaperChunk, tag: string): number {
	return reaperChunks(chunk, tag).reduce(
		(sum, chain) =>
			sum +
			["VST", "JS", "AU", "DX", "LV2", "CLAP", "VIDEO_EFFECT", "CONTAINER"].reduce(
				(found, kind) => found + reaperChunks(chain, kind).length,
				0
			),
		0
	)
}
