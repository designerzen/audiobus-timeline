/** Read an ACID project (.acd, ACID 3 to 7) as an audio arrangement.
 *
 * The format is undocumented. FORMAT.md lists every field read here and how it was confirmed.
 */
import {
	tempoMap,
	type ArrangementClip,
	type ArrangementMedia,
	type ArrangementPoint,
	type ArrangementTempo,
	type ArrangementTrack,
	type AudioArrangement
} from "../arrangement.ts"

const ID = {
	riff: "66666972-912e-11cf-a5d6-28db04c10000",
	list: "7473696c-912f-11cf-a5d6-28db04c10000",
	acid: "ea1c076d-efa3-4c78-9057-7f79ee252aae",
	project: "b28f2d5a-230f-11d2-86af-00c04f8edb8a",
	timebase: "946739be-391a-4384-8785-38bda35f409a",
	tempo: "55165207",
	track: "4d6c0748-2316-11d2-86b0-00c04f8edb8a",
	trackRecord: "4d6c0749-2316-11d2-86b0-00c04f8edb8a",
	mix: "69d46c27-7f0b-11d2-8717-00c04f8edb8a",
	clip: "8a805ca9",
	media: "bf0a0344-f8a7-47f4-88cb-a63c7756ba9e",
	loop: "5c538752-e345-4f78-83b8-551935b4c6f7",
	event: "168d206a-2321-11d2-86b0-00c04f8edb8a",
	envelope: "84701b5c",
	section: "fb556671",
	marker: "abf76256",
	folder: "bb0bfbd0",
	folderTrack: "4d9c952b-4c34-4266-95f5-19126b4420a8",
	info: "71234f1d-5257-11d2-86dc-00c04f8edb8a"
}
type ChunkName = keyof typeof ID
/** Some GUIDs were only seen in part, so match on what is known */
const is = (guid: string, name: ChunkName) => guid.startsWith(ID[name])

const TYPES = ["loop", "oneshot", "beatmapped"] as const
const MAX_DEPTH = 32
const TICK_LIMIT = 24576 * 1e6
/** 100 ns units in a second */
const HNS = 1e7

type TempoMap = ReturnType<typeof tempoMap>
interface Leaf {
	guid: string
	fields: Fields
	form?: undefined
}
interface List {
	form: string
	children: AcidNode[]
}
type AcidNode = Leaf | List

const hex = (value: number, digits: number) => value.toString(16).padStart(digits, "0")
function guidAt(view: DataView, at: number): string {
	let tail = ""
	for (let i = 8; i < 16; i++) {
		tail += hex(view.getUint8(at + i), 2)
	}
	return [
		hex(view.getUint32(at, true), 8),
		hex(view.getUint16(at + 4, true), 4),
		hex(view.getUint16(at + 6, true), 4),
		tail.slice(0, 4),
		tail.slice(4)
	].join("-")
}

/** A leaf's bytes, reading zero beyond its end: older builds write shorter records than newer ones */
class Fields {
	readonly view: DataView
	constructor(view: DataView, start: number, size: number) {
		this.view = new DataView(view.buffer, view.byteOffset + start, size)
	}
	get size() {
		return this.view.byteLength
	}
	private has(at: number, bytes: number) {
		return at >= 0 && at + bytes <= this.size
	}
	u16(at: number) {
		return this.has(at, 2) ? this.view.getUint16(at, true) : 0
	}
	u32(at: number) {
		return this.has(at, 4) ? this.view.getUint32(at, true) : 0
	}
	i32(at: number) {
		return this.has(at, 4) ? this.view.getInt32(at, true) : 0
	}
	f32(at: number) {
		return this.has(at, 4) ? this.view.getFloat32(at, true) : 0
	}
	f64(at: number) {
		return this.has(at, 8) ? this.view.getFloat64(at, true) : 0
	}
	i64(at: number) {
		return this.has(at, 8) ? Number(this.view.getBigInt64(at, true)) : 0
	}
	text(at: number, bytes: number) {
		const end = Math.min(this.size, at + bytes)
		let out = ""
		for (let i = at; i + 1 < end; i += 2) {
			const code = this.u16(i)
			if (!code) {
				break
			}
			out += String.fromCharCode(code)
		}
		return out
	}
}

function parseNodes(view: DataView, start: number, end: number, depth = 0): AcidNode[] {
	if (depth > MAX_DEPTH) {
		throw new Error("This ACID project is nested too deeply to read")
	}
	const nodes: AcidNode[] = []
	for (let at = start; end - at >= 24;) {
		const guid = guidAt(view, at),
			size = Number(view.getBigUint64(at + 16, true))
		if (size < 24 || at + size > end) {
			throw new Error("This ACID project is damaged or incomplete")
		}
		if (guid === ID.list && size >= 40) {
			nodes.push({
				form: guidAt(view, at + 24),
				children: parseNodes(view, at + 40, at + size, depth + 1)
			})
		} else {
			nodes.push({ guid, fields: new Fields(view, at + 24, size - 24) })
		}
		at += (size + 7) & ~7
	}
	return nodes
}
function* leaves(nodes: AcidNode[]): Generator<Leaf> {
	for (const node of nodes) {
		if (node.form === undefined) {
			yield node
		} else {
			yield* leaves(node.children)
		}
	}
}
function find(nodes: AcidNode[], name: ChunkName): Fields | undefined {
	for (const leaf of leaves(nodes)) {
		if (is(leaf.guid, name)) {
			return leaf.fields
		}
	}
}
function* lists(nodes: AcidNode[], name: ChunkName): Generator<AcidNode[]> {
	for (const node of nodes) {
		if (node.form === undefined) {
			continue
		}
		if (is(node.form, name)) {
			yield node.children
		} else {
			yield* lists(node.children, name)
		}
	}
}

const inRange = (value: number | undefined, low: number, high: number, fallback: number) =>
	value !== undefined && Number.isFinite(value) && value >= low && value <= high
		? value
		: fallback
const powerOfTwo = (value: number) => value > 0 && (value & (value - 1)) === 0
function readMeter(denominator: number, numerator: number) {
	if (numerator < 1 || numerator > 64 || denominator < 1 || denominator > 64) {
		return
	}
	if (powerOfTwo(denominator)) {
		return { numerator, denominator }
	}
	return powerOfTwo(numerator) ? { numerator: denominator, denominator: numerator } : undefined
}

/** ACID stores microseconds a beat. Undo the rounding: 444444 is 135 BPM. */
function bpmOf(microseconds: number): number {
	const exact = 6e7 / microseconds
	for (const places of [0, 1, 2, 3]) {
		const bpm = Number(exact.toFixed(places))
		if (bpm > 0 && Math.round(6e7 / bpm) === microseconds) {
			return bpm
		}
	}
	return exact
}

function readTempos(nodes: AcidNode[], bpm: number): ArrangementTempo[] {
	const tempos: ArrangementTempo[] = []
	for (const { guid, fields } of leaves(nodes)) {
		if (is(guid, "tempo") && fields.u32(24)) {
			// The stored value keeps the map exact, so don't round it here
			tempos.push({
				tick: fields.i64(16),
				time: fields.i64(8) / HNS,
				bpm: 6e7 / fields.u32(24)
			})
		}
	}
	tempos.sort((a, b) => a.tick - b.tick)
	if (!tempos.length || tempos[0].tick > 0) {
		tempos.unshift({ tick: 0, time: 0, bpm })
	}
	return tempos
}

function readMedia(nodes: AcidNode[], track?: Fields): ArrangementMedia | undefined {
	const media: ArrangementMedia = {
		path: "",
		name: "",
		duration: 0,
		type: "loop",
		beats: 0,
		tempo: 0,
		root: null
	}
	const loop = find(nodes, "loop")
	if (loop) {
		const flags = loop.u32(8)
		if (flags & 1) {
			media.type = "oneshot"
		}
		if (flags & 2) {
			media.root = loop.u16(12) % 12
		}
		media.beats = inRange(loop.u32(20), 1, 1e6, 0)
		media.tempo = inRange(loop.f32(28), 10, 1000, 0)
	}
	const file = find(nodes, "media")
	if (file) {
		const text = file.u32(0),
			[path, relative, title] = [file.u32(20), file.u32(24), file.u32(28)]
		media.path = file.text(text, path) || file.text(text + path, relative)
		const tail = text + path + relative + title
		// The user can change a track's type, so this outranks the file's own
		if (tail + 24 <= file.size) {
			media.type = TYPES[file.u32(tail + 8)] ?? "loop"
			media.duration = file.i64(tail + 16) / HNS
		}
	} else if (track?.u32(0) === 0x40) {
		media.path = track.text(0x40, track.u32(0x20))
	}
	media.name = media.path.split(/[\\/]/).pop()!
	// Notes recorded in ACID live inside the project, under META:, not as audio
	return media.path && !/^META:|\.midi?$/i.test(media.path) ? media : undefined
}

function readEnvelope(fields: Fields, map: TempoMap): ArrangementPoint[] | null {
	const count = Math.min(fields.u32(24), Math.max(1, Math.floor((fields.size - 0x50) / 24) + 1))
	const [low, high, rest] = [fields.f32(12), fields.f32(16), fields.f32(20)]
	const points: ArrangementPoint[] = []
	for (let i = 0; i < count; i++) {
		const at = i ? 0x50 + 24 * (i - 1) : 0x20
		points.push({
			time: map.seconds(fields.i64(at)),
			value: inRange(fields.f32(at + 8), low, high, rest),
			curve: fields.i32(at + 12)
		})
	}
	points.sort((a, b) => a.time - b.time)
	return points.some((point) => point.value !== rest) ? points : null
}

function readClip(
	event: Fields,
	media: ArrangementMedia,
	pitch: number,
	map: TempoMap
): Omit<ArrangementClip, "media"> | undefined {
	const head = event.u32(0),
		tick = event.i64(16),
		length = event.i64(24),
		oneshot = media.type === "oneshot"
	if (length <= 0 || Math.abs(tick) > TICK_LIMIT || (!oneshot && length > TICK_LIMIT)) {
		return
	}
	// Positions are beats. A one-shot's length is time; any other clip's is beats.
	const start = map.seconds(tick),
		end = oneshot ? start + length / HNS : map.seconds(tick + length),
		duration = end - start
	const fade = (seconds: number) => Math.min(duration, Math.max(0, seconds))
	return {
		start,
		duration,
		offset: Math.max(0, event.i64(32) / HNS),
		reversed: !!(event.u32(8) & 0x20),
		pitch: pitch + inRange(event.f64(40), -60, 60, 0),
		gain: inRange(event.f32(head + 24), 0, 16, 1),
		fadeIn: fade(map.seconds(tick + event.i64(head + 8)) - start),
		fadeOut: fade(end - map.seconds(map.tick(end) - event.i64(head + 16))),
		curveIn: event.i32(head + 32),
		curveOut: event.i32(head + 36)
	}
}

/** The folder tree, which also holds the order tracks are shown in */
function readFolders(nodes: AcidNode[], view: DataView) {
	const place = new Map<number, { group: string; order: number }>()
	const visit = (list: AcidNode[], group: string) => {
		for (const { guid, fields } of leaves(list)) {
			if (guid === ID.folderTrack) {
				place.set(fields.u32(16), { group, order: place.size })
			} else if (is(guid, "folder")) {
				const bytes = fields.u32(24),
					start = fields.view.byteOffset - view.byteOffset
				visit(
					parseNodes(view, start + 28 + bytes, start + fields.size),
					fields.text(28, bytes)
				)
			}
		}
	}
	visit(nodes, "")
	return place
}

function readInfo(fields?: Fields): Map<string, string> {
	const info = new Map<string, string>()
	if (!fields) {
		return info
	}
	for (let at = fields.u32(0), left = fields.u32(4); left-- > 0 && at + 8 <= fields.size;) {
		const key = String.fromCharCode(...[0, 1, 2, 3].map((i) => fields.view.getUint8(at + i))),
			size = fields.u32(at + 4)
		info.set(key, fields.text(at + 8, size).trim())
		at += 8 + size
	}
	return info
}

function readSections(nodes: AcidNode[], map: TempoMap): AudioArrangement["sections"] {
	const sections: AudioArrangement["sections"] = []
	for (const { guid, fields } of leaves(nodes)) {
		if (is(guid, "section")) {
			const tick = fields.i64(8)
			sections.push({
				name: fields.text(0x30, fields.u32(0x20)) || "Section",
				start: map.seconds(tick),
				end: map.seconds(tick + fields.i64(16))
			})
		} else if (is(guid, "marker")) {
			sections.push({
				name: fields.text(0x28, fields.u32(0x20)) || `Marker ${fields.u32(0x18)}`,
				start: map.seconds(fields.i64(8)),
				end: null
			})
		}
	}
	return sections.sort((a, b) => a.start - b.start)
}

const leftOut = (count: number, one: string, many: string) =>
	`${count} ${count === 1 ? one : many} left out`

export function parseAcidProject(bytes: Uint8Array, name = "ACID project"): AudioArrangement {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const magic = view.byteLength >= 40 ? view.getUint32(0, false) : 0
	if (magic === 0x52494646 && view.getUint32(8, false) === 0x41434944) {
		throw new Error(
			"This project was saved by ACID 1 or 2. Open and save it in a newer ACID, then load that copy."
		)
	}
	if (magic !== 0x72696666 || guidAt(view, 0) !== ID.riff || guidAt(view, 24) !== ID.acid) {
		throw new Error("This is not an ACID project")
	}
	const nodes = parseNodes(view, 40, view.byteLength)

	const base = find(nodes, "timebase"),
		project = find(nodes, "project")
	const ppq = inRange(base?.u32(4) || project?.u32(44), 1, 1e7, 24576)
	const bpm = inRange(base?.u32(8) ? bpmOf(base.u32(8)) : project?.f64(24), 10, 1000, 120)
	const meter = (base && readMeter(base.u16(16), base.u16(18))) ??
		(project && readMeter(project.u16(40), project.u16(42))) ?? {
			numerator: 4,
			denominator: 4
		}
	// 127 means that ACID leaves loops in their own keys
	const keyNote = base?.u32(12) ?? 0
	const key = keyNote > 0 && keyNote < 127 ? keyNote % 12 : null
	const tempos = readTempos(nodes, bpm),
		map = tempoMap(tempos, ppq)

	const media: ArrangementMedia[] = [],
		mediaIndex = new Map<string, number>(),
		place = readFolders(nodes, view)
	const tracks: { order: number; track: ArrangementTrack }[] = []
	let silent = 0,
		automation = 0
	for (const list of lists(nodes, "track")) {
		const header = find(list, "trackRecord")
		const recent = header?.u32(0) === 0x38,
			older = header?.u32(0) === 0x40
		const clipLists = [...lists(list, "clip")]
		const sources = (clipLists.length ? clipLists : [list]).map((clip) =>
			readMedia(clip, header)
		)
		const first = sources.find((source) => source !== undefined)
		if (!first) {
			silent++
			continue
		}
		const mix = find(list, "mix"),
			id = recent ? header!.u32(0x18) : tracks.length
		let trackName = "",
			trackPitch = 0
		if (recent) {
			trackName = header!.text(0x38, header!.u32(0x1c))
			trackPitch = header!.f32(0x20)
		} else if (older) {
			trackName = header!.text(0x40 + header!.u32(0x20), header!.u32(0x24))
			trackPitch = header!.f32(0x28)
		}
		trackPitch = inRange(trackPitch, -60, 60, 0)
		const track: ArrangementTrack = {
			id,
			name: trackName || first.name.replace(/\.\w+$/, ""),
			group: place.get(id)?.group ?? "",
			volume: inRange(mix?.f32(12), 0, 16, 1),
			pan: inRange(mix?.f32(16), -1, 1, 0),
			// Where ACID keeps mute and solo is not known
			mute: false,
			solo: false,
			volumeEnvelope: null,
			panEnvelope: null,
			clips: []
		}
		for (const { guid, fields } of leaves(list)) {
			if (is(guid, "event")) {
				// Newer builds hold several sources on a track; each event picks one
				const source = sources[fields.u32(0) >= 0x50 ? fields.u32(0x48) : 0] ?? first
				// ACID moves loops with a root note to the project's key, the short way
				const shift =
					key !== null && source.root !== null && source.type !== "oneshot"
						? ((key - source.root + 17) % 12) - 5
						: 0
				const clip = readClip(fields, source, trackPitch + shift, map)
				if (!clip) {
					continue
				}
				const identity = [
					source.path.toLowerCase(),
					source.type,
					source.beats,
					source.tempo
				].join("|")
				let index = mediaIndex.get(identity)
				if (index === undefined) {
					index = media.push(source) - 1
					mediaIndex.set(identity, index)
				}
				track.clips.push({ media: index, ...clip })
			} else if (is(guid, "envelope")) {
				const type = fields.u32(8)
				if (type === 0) {
					track.volumeEnvelope = readEnvelope(fields, map)
				} else if (type === 1) {
					track.panEnvelope = readEnvelope(fields, map)
				} else {
					automation++
				}
			}
		}
		track.clips.sort((a, b) => a.start - b.start)
		tracks.push({ order: place.get(id)?.order ?? 1e6 + tracks.length, track })
	}
	if (!tracks.length) {
		throw new Error(
			silent
				? "This ACID project only has MIDI tracks, which cannot be read"
				: "This ACID project has no tracks"
		)
	}
	tracks.sort((a, b) => a.order - b.order)

	const warnings: string[] = []
	if (silent) {
		warnings.push(leftOut(silent, "MIDI or empty track was", "MIDI or empty tracks were"))
	}
	if (automation) {
		warnings.push(leftOut(automation, "effect envelope was", "effect envelopes were"))
	}
	if (media.some((item) => item.type === "beatmapped")) {
		warnings.push(
			"Check the timing of Beatmapped tracks: their settings have not been tested against a real project"
		)
	}

	const info = readInfo(find(nodes, "info"))
	let duration = 0
	for (const { track } of tracks) {
		for (const clip of track.clips) {
			duration = Math.max(duration, clip.start + clip.duration)
		}
	}
	return {
		title: info.get("INAM") || name.replace(/\.acd(-bak)?$/i, ""),
		artist: info.get("IART") || "",
		ppq,
		bpm: tempos.length > 1 ? tempos[0].bpm : bpm,
		meter,
		key,
		tempos,
		sections: readSections(nodes, map),
		media,
		tracks: tracks.map(({ track }) => track),
		warnings,
		duration
	}
}
