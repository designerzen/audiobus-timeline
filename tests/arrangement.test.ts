import { describe, expect, it } from "vitest"
import {
	barsAndBeats,
	clipLevel,
	clipTimeMap,
	envelopeAt,
	retempo,
	sounding,
	tempoMap
} from "../src/arrangement.ts"
import { isArrangement } from "../src/check.ts"
import { createDawProject } from "../src/dawproject.ts"
import { createCueSheet, createEventList, createTracklist, listEvents } from "../src/lists.ts"
import { rulerLines } from "../src/grid.ts"
import { boothSet } from "./fixtures/set.ts"
import { changing } from "./fixtures/changing.ts"

describe("retempo", () => {
	const slow = retempo(changing, 60)
	it("keeps clips on their beats, stretches loops and leaves one-shots alone", () => {
		const [loop, hit] = slow.tracks.map(({ clips }) => clips[0])
		const before = tempoMap(changing.tempos, changing.ppq)
		// At 60 BPM a beat lasts a second
		expect(loop.start).toBeCloseTo(before.tick(1) / changing.ppq, 9)
		expect(loop.start + loop.duration).toBeCloseTo(before.tick(3.6) / changing.ppq, 9)
		expect(hit.start).toBeCloseTo(-1, 9)
		expect(hit.duration).toBe(1)
		expect(slow.sections[0]).toMatchObject({ start: 0, end: 4 })
	})
	it("reads as much of a loop as before, at one steady rate", () => {
		const map = clipTimeMap(slow.tracks[0].clips[0], slow)
		expect(map).toHaveLength(2)
		const then = clipTimeMap(changing.tracks[0].clips[0], changing).at(-1)![1]
		expect(map[1][1]).toBeCloseTo(then, 9)
	})
	it("does not touch the original, or a DJ set, which follows its decks", () => {
		expect(changing.tempos).toHaveLength(2)
		const set = boothSet()
		expect(retempo(set, 90)).toBe(set)
	})
})

it("reads envelopes and fades part way along their curves", () => {
	const points = [
		{ time: 1, value: 0, curve: 1 },
		{ time: 3, value: 1, curve: 0 },
		{ time: 5, value: 0.25, curve: 1 }
	]
	expect([0, 2, 4, 9].map((time) => envelopeAt(points, time, 1))).toEqual([0, 0.5, 1, 0.25])
	expect(envelopeAt(null, 2, 0.7)).toBe(0.7)
	const clip = { ...changing.tracks[0].clips[0], duration: 4, gain: 0.5, fadeIn: 1, fadeOut: 2 }
	expect([0, 0.5, 1.5, 3, 4].map((at) => clipLevel(clip, at))).toEqual([0, 0.25, 0.5, 0.25, 0])
})

it("hears a set's recording or its stems, never both", () => {
	const set = boothSet()
	expect(set.tracks.map((track) => sounding(track, set))).toEqual([true, false])
	set.heard = "recording"
	expect(set.tracks.map((track) => sounding(track, set))).toEqual([false, true])
	const [a, b] = changing.tracks
	expect(sounding(a, { tracks: [a, { ...b, solo: true }] })).toBe(false)
})

it("counts bars, and rules a set by the clock", () => {
	expect(barsAndBeats(changing, 2)).toBe("2.1")
	expect([...rulerLines(changing, 50, 0, 4)]).toEqual([
		["1", 0],
		["2", 2],
		["3", 3.6]
	])
	// And beats, once there is room for them
	const close = [...rulerLines(changing, 200, 1.9, 2.5)].map(([label]) => label)
	expect(close).toEqual(["1.4", "2", "2.2"])
	expect([...rulerLines(boothSet(), 10, 0, 10)]).toEqual([
		["0:00", 0],
		["0:05", 5],
		["0:10", 10]
	])
})

describe("lists", () => {
	const set = boothSet()
	it("names each record and when it came in", () => {
		expect(createTracklist(set)).toBe("Friday\r\n\r\n0:00  Someone — One\r\n0:06  =Two\r\n")
		const cue = createCueSheet(set, "Friday.wav")
		expect(cue).toContain('  TRACK 02 AUDIO\r\n    TITLE "=Two"\r\n    INDEX 01 00:06:00')
		expect(cue).toContain('PERFORMER "Someone"')
	})
	it("lists the mixer's moves, safely for a spreadsheet", () => {
		const moves = listEvents(set).filter(({ time }) => time === 3)
		expect(moves.map(({ event, detail }) => [event, detail])).toEqual([
			["Crossfader", "0% to 50%"],
			["High", "0 to 4"]
		])
		expect(createEventList(set)).toContain("6.000,0:06,B,Record,'=Two")
	})
})

it("writes DAWproject clips in beats, with names escaped", () => {
	const plain = { ...changing, tempos: [changing.tempos[0]] }
	plain.media = plain.media.map((one) => ({ ...one, name: 'A & "B"' }))
	const xml = createDawProject(plain, { sampleRate: 48000, colors: ["#fff"] })
	expect(xml).toContain('<Clip name="A &amp; &quot;B&quot;" time="2" duration="5.2"')
})

it("refuses arrangements that could not be drawn or played", () => {
	expect(isArrangement(changing)).toBe(true)
	expect(isArrangement(boothSet())).toBe(true)
	const broken = (change: (set: any) => void) => {
		const set = boothSet()
		change(set)
		return isArrangement(set)
	}
	expect(isArrangement(null)).toBe(false)
	expect(broken((set) => (set.tempos = []))).toBe(false)
	expect(broken((set) => (set.tempos[0].bpm = 0))).toBe(false)
	expect(broken((set) => (set.tracks[0].clips[0].media = 9))).toBe(false)
	expect(broken((set) => (set.tracks[0].clips[0].duration = 0))).toBe(false)
	expect(broken((set) => (set.tracks[0].eq = { high: [{ time: "x" }] }))).toBe(false)
})
