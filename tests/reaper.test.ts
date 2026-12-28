import { readFileSync } from "node:fs"
import { zipSync, unzipSync } from "fflate"
import { describe, expect, it } from "vitest"
import {
	along,
	clipTimeMap,
	envelopeAt,
	retempo,
	tempoMap,
	type AudioArrangement
} from "../src/arrangement.ts"
import { audioLength } from "../src/audio-length.ts"
import { isArrangement } from "../src/check.ts"
import { exportArrangement } from "../src/export.ts"
import {
	detectArrangementFile,
	importArrangement,
	importReaperArrangement,
	inspectReaperFile
} from "../src/import.ts"
import { fadeAt } from "../src/reaper/curves.ts"
import { parseReaperArrangement } from "../src/reaper/read.ts"
import { changing } from "./fixtures/changing.ts"

// Saved by REAPER 7.86, after a script made one of everything
const written = readFileSync(new URL("./fixtures/written-by-reaper.rpp", import.meta.url), "utf8")
const file = (data: BlobPart, name: string) => new File([data], name)
/** A silent mono WAV of 8-bit samples at 1 kHz */
const wav = (seconds: number, name: string) => {
	const view = new DataView(new ArrayBuffer(44 + seconds * 1000))
	const text = (at: number, value: string) =>
		[...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
	text(0, "RIFF")
	text(8, "WAVEfmt ")
	view.setUint32(16, 16, true)
	view.setUint32(28, 1000, true)
	text(36, "data")
	view.setUint32(40, seconds * 1000, true)
	return file(view.buffer, name)
}
const source = '<SOURCE WAVE\nFILE "C:/Audio/a.wav"\n>'
const item = (fields = "", from = source, place = "POSITION 0\nLENGTH 1") =>
	`<ITEM\n${place}\n${fields}\n${from}\n>`
const track = (items: string, fields = "") => `<TRACK\nNAME "One"\n${fields}\n${items}\n>`
const project = (body: string, fields = "TEMPO 120 4 4") =>
	`<REAPER_PROJECT 0.1 "7.86/win64" 1 0\n${fields}\n${body}\n>`
const read = (body: string, fields?: string, length?: number) =>
	parseReaperArrangement(project(body, fields), "Song.rpp", { lengthOf: () => length })
const clipOf = (fields: string, from?: string, length?: number) =>
	read(track(item(fields, from)), undefined, length).tracks[0].clips[0]

describe("a project written by REAPER", () => {
	const song = parseReaperArrangement(written, "probe.rpp", {
		lengthOf: (path) => (path.endsWith("dc.wav") ? 8 : 4)
	})
	const named = (name: string) => song.tracks.find((one) => one.name === name)!
	it("is an arrangement, with its title, meter and sections", () => {
		expect(isArrangement(song)).toBe(true)
		expect(song).toMatchObject({
			title: "A title",
			artist: "Someone",
			meter: { numerator: 4, denominator: 4 }
		})
		expect(song.sections.map(({ name }) => name)).toEqual(['it\'s a "mark"', "Region one"])
		expect(song.sections[0].end).toBeNull()
		expect(song.sections[1].end).toBeCloseTo(5.3333, 3)
	})
	it("follows a ramp in tempo", () => {
		const map = tempoMap(song.tempos, song.ppq)
		expect(map.tick(5.333333333333) / song.ppq).toBeCloseTo(8, 6)
		expect(map.bpm(6)).toBe(60)
	})
	it("reads fades, rates and takes", () => {
		expect(named("fades").clips.map(({ curveIn }) => curveIn)).toEqual([1, 2, -2, 3, -3, 4, 4])
		expect(named("fades").clips.map(({ curveOut }) => curveOut)).toEqual([
			1, -2, 2, -3, 3, 4, 4
		])
		// An automatic crossfade is used instead of the item's own fade
		expect(named("curved fades").clips[0].fadeIn).toBeCloseTo(0.253, 3)
		const [stretched, resampled, quiet] = named("rates").clips
		expect(named("rates").clips).toHaveLength(3)
		expect(stretched).toMatchObject({ offset: 1, pitch: 3.5 })
		expect(stretched.varispeed).toBeUndefined()
		expect(resampled.varispeed).toBe(true)
		expect(quiet.gain).toBeCloseTo(-0.125, 9)
		expect(song.media[named("takes").clips[0].media].name).toBe("ramp.wav")
	})
	it("reads what is backwards, stretched or in a lane that plays", () => {
		expect(named("reverse").clips.map(({ reversed }) => reversed)).toEqual([true, true, false])
		expect(named("reverse").clips[1].offset).toBe(2)
		const [bent] = named("stretch").clips
		expect(bent.offset).toBe(0.5)
		expect(along(clipTimeMap(bent, song), 1.024605051 / 2)).toBeCloseTo(1.5, 6)
		expect(named("lanes").clips).toHaveLength(1)
		expect(song.media[named("lanes").clips[0].media].name).toBe("ramp.wav")
	})
	it("reads envelopes, whose volume moves as a fader does", () => {
		const { volumeEnvelope, panEnvelope } = named("env")
		expect(envelopeAt(volumeEnvelope, 0, 1)).toBe(1)
		expect(envelopeAt(volumeEnvelope, 1.06, 1)).toBeCloseTo(0.25, 6)
		// Half way in time is less than half way in gain
		expect(envelopeAt(volumeEnvelope, 0.5259, 1)).toBeCloseTo(0.522, 2)
		expect(envelopeAt(panEnvelope, 0, 0)).toBe(-1)
	})
	it("says what it left out", () => {
		expect(song.warnings).toContain("1 send between tracks left out")
		expect(song.warnings).toContain("1 pan setting on items or folders left out")
	})
})

describe("items", () => {
	it("keeps silence before a file, and stops where a section does", () => {
		expect(clipOf("SOFFS -0.25")).toMatchObject({ start: 0.25, duration: 0.75, offset: 0 })
		const section = `<SOURCE SECTION\nLENGTH 0.5\nMODE 0\nSTARTPOS 2\n${source}\n>`
		expect(clipOf("SOFFS 0.1", section)).toMatchObject({ offset: 2.1, duration: 0.4 })
	})
	it("repeats a section, and finds a reversed one from the file's length", () => {
		const section = (mode: number) =>
			`<SOURCE SECTION\nLENGTH 0.4\nMODE ${mode}\nSTARTPOS 1\n${source}\n>`
		const { clips } = read(track(item("LOOP 1\nSOFFS 0.1", section(0)))).tracks[0]
		expect(clips.map(({ start }) => +start.toFixed(6))).toEqual([0, 0.3, 0.7])
		expect(clips.map(({ offset }) => +offset.toFixed(6))).toEqual([1.1, 1, 1])
		expect(clipOf("", section(2), 4)).toMatchObject({ reversed: true })
		expect(clipOf("", section(2), 4).offset).toBeCloseTo(2.6, 9)
		expect(read(track(item("", section(2)))).warnings[0]).toContain("Check 1 reversed section")
	})
	it("leaves out what a later item covers when items do not mix", () => {
		const under = item("", source, "POSITION 0\nLENGTH 4")
		const over = item("", source, "POSITION 1\nLENGTH 1")
		const spans = (mix: number) =>
			read(track(`${under}\n${over}`), `ITEMMIX ${mix}`).tracks[0].clips.map(
				({ start, duration, offset }) => [start, duration, offset]
			)
		expect(spans(1)).toEqual([
			[0, 4, 0],
			[1, 1, 0]
		])
		expect(spans(0)).toEqual([
			[0, 1, 0],
			[1, 1, 0],
			[2, 2, 2]
		])
	})
	it("stretches those that follow the tempo, and only moves the others", () => {
		const body = track(`${item("BEAT 1\nPLAYRATE 1.5 1 0")}\n${item("BEAT 2")}`)
		const { tracks, media } = retempo(read(body), 60)
		const [follows, free] = tracks[0].clips
		expect(follows).toMatchObject({ duration: 2 })
		expect(follows.map!.at(-1)).toEqual([2, 1.5])
		expect(free.duration).toBe(1)
		expect(media.map(({ type }) => type)).toEqual(["beatmapped", "oneshot"])
	})
})

it("takes levels, mutes and solos from folders and the master", () => {
	const song = read(
		`<TRACK\nNAME Drums\nISBUS 1 1\nVOLPAN 0.5 0.25\nMUTESOLO 0 1 0\n>
${track(item(), "VOLPAN 0.5 0\nISBUS 2 -1")}
${track(item(), "MUTESOLO 1 0 0")}
${track(item(), "MAINSEND 0")}`,
		"MASTER_VOLUME 0.5 0"
	)
	expect(
		song.tracks.map(({ group, volume, pan, mute, solo }) => [group, volume, pan, mute, solo])
	).toEqual([
		["Drums", 0.125, 0.25, false, true],
		["", 0.5, 0, true, false],
		["", 0.5, 0, true, false]
	])
})
it("bends fades as REAPER does", () => {
	expect(fadeAt(1, 0, 0.5)).toBe(0.75)
	expect(fadeAt(2, 0, 0.5)).toBe(0.5)
	expect(fadeAt(2, 1, 0.5)).toBe(0.25)
	expect(fadeAt(0, 0.5, 0.5)).toBeCloseTo(0.281, 3)
})
it("reads notes whose quotes do not pair, and explains what it cannot play", () => {
	expect(read(track(item()), '<NOTES 0 2\n|say "hello\n>').tracks).toHaveLength(1)
	expect(() => read(track(item("", "<SOURCE MIDI\nHASDATA 1 960 QN\n>")))).toThrow(
		"only has MIDI"
	)
	expect(() => read("")).toThrow("no audio items")
	expect(() => parseReaperArrangement("hello", "a.rpp")).toThrow("REAPER")
})

describe("files", () => {
	it("pairs a project with its audio by name, and measures it", async () => {
		const audio = wav(3, "A.WAV")
		expect(await audioLength(audio)).toBe(3)
		expect(await audioLength(file("not audio at all, but long", "x.wav"))).toBeUndefined()
		const { arrangement, files } = await importReaperArrangement(
			file(project(track(item())), "Song.rpp"),
			[wav(1, "b.wav"), audio]
		)
		expect(files).toEqual([audio])
		expect(arrangement).toMatchObject({ title: "Song", media: [{ duration: 3 }] })
	})
	it("is known by its contents, alone or in a ZIP", async () => {
		const text = project(track(`${item()}\n${item("", "<SOURCE MIDI\nHASDATA 1 960 QN\n>")}`))
		expect(await detectArrangementFile(file(text, "a.txt"))).toBe("reaper")
		expect(await inspectReaperFile(file(text, "a.txt"))).toEqual({ audio: true, midi: true })
		const zip = file(
			zipSync({ "Song/a.rpp": new TextEncoder().encode(text) }) as BlobPart,
			"a.zip"
		)
		expect(await detectArrangementFile(zip)).toBe("reaper")
		const { arrangement } = await importArrangement(zip)
		expect(arrangement.warnings).toEqual(["1 MIDI item left out of this timeline"])
	})
	it("comes back as it was written, with its audio", async () => {
		const audio = [wav(2, "clicks.wav"), wav(1, "ramp.wav")]
		const from: AudioArrangement = structuredClone(changing)
		const [loop, hit] = from.tracks
		Object.assign(loop, { group: "Drums", volume: 0.5, pan: -0.25 })
		Object.assign(hit, { group: "Drums", mute: true })
		Object.assign(loop.clips[0], { fadeIn: 0.5, curveIn: -2, fadeOut: 0.25, curveOut: 2 })
		Object.assign(loop.clips[0], { gain: -0.5, pitch: 3 })
		loop.panEnvelope = [
			{ time: 0, value: -1, curve: 4 },
			{ time: 2, value: 1, curve: 1 }
		]
		const made = await exportArrangement("rpp-zip", from, audio)
		expect(made.file.name).toBe("Changing.reaper.zip")
		const inside = Object.keys(unzipSync(new Uint8Array(await made.file.arrayBuffer())))
		expect(inside).toEqual(["Changing.rpp", "audio/01 clicks.wav", "audio/02 ramp.wav"])
		const { arrangement, files } = await importArrangement(made.file)
		expect(files.map((one) => (one as File).size)).toEqual(audio.map(({ size }) => size))
		expect(arrangement.sections).toEqual(from.sections)
		expect(arrangement.tempos.map(({ time, bpm }) => [time, bpm])).toEqual([
			[0, 120],
			[2, 150]
		])
		for (const [index, { clips, ...levels }] of arrangement.tracks.entries()) {
			const { clips: before, id: _, ...wanted } = from.tracks[index]
			expect(levels).toMatchObject(wanted)
			const { media: __, start, duration, offset, ...rest } = before[0]
			const cut = Math.max(0, -start)
			expect(clips[0]).toMatchObject(rest)
			expect(clips[0].start).toBeCloseTo(start + cut, 9)
			expect(clips[0].duration).toBeCloseTo(duration - cut, 9)
			expect(clips[0].offset).toBeCloseTo(offset + cut, 9)
		}
		const [again] = arrangement.tracks[0].clips
		for (const [x, y] of clipTimeMap(loop.clips[0], from)) {
			expect(along(clipTimeMap(again, arrangement), x)).toBeCloseTo(y, 8)
		}
	})
})
