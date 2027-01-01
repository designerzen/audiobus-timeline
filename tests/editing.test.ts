import { beforeEach, describe, expect, it, vi } from "vitest"
import {
	along,
	clipTimeMap,
	type ArrangementClip,
	type AudioArrangement
} from "../src/arrangement.ts"
import {
	addPoint,
	movePoints,
	parametersOf,
	removePoints,
	type Lane
} from "../src/editing/automation.ts"
import {
	copyClips,
	fadeClips,
	moveClips,
	pasteClips,
	removeClips,
	reverseClips,
	slipClips,
	splitClips,
	trimClips
} from "../src/editing/clips.ts"
import { crossfadesOf, withCrossfades } from "../src/editing/crossfades.ts"
import { Editing } from "../src/editing/editing.ts"
import { addMarker, addTrack } from "../src/editing/tracks.ts"
import { OutputTimeline } from "../src/output-timeline.ts"
import { parseReaperArrangement } from "../src/reaper/read.ts"
import { createReaperFromArrangement } from "../src/reaper/write.ts"
import { changing } from "./fixtures/changing.ts"
import { boothSet } from "./fixtures/set.ts"

const clip = (start: number, duration: number, more: Partial<ArrangementClip> = {}) => ({
	...structuredClone(changing.tracks[1].clips[0]),
	start,
	duration,
	reversed: false,
	...more
})
/** One-shots on one track, from a ten-second file, at a steady 120 BPM */
function withClips(...clips: ArrangementClip[]): AudioArrangement {
	const made = structuredClone(changing)
	made.tempos = [made.tempos[0]]
	made.media[1].duration = 10
	made.tracks[1].clips = clips
	made.tracks[0].clips = []
	made.sections = []
	made.duration = 20
	return made
}
const only = <T>(list: Iterable<T> | undefined): T => {
	const all = [...(list ?? [])]
	expect(all).toHaveLength(1)
	return all[0]
}
/** Where in its file a clip is at a time in the arrangement */
const reads = (one: ArrangementClip, arrangement: AudioArrangement, time: number) =>
	one.offset + along(clipTimeMap(one, arrangement), time - one.start)

describe("clips", () => {
	it("keeps what they play in place when trimmed, split or extended", () => {
		const { clips } = changing.tracks[0]
		const before = reads(clips[0], changing, 2.4)
		const held = new Set(clips)
		// The loop is two seconds long, so its places repeat
		const around = (seconds: number) => seconds - Math.round(seconds / 2) * 2
		const trimmed = trimClips(changing, held, "start", 0.7)
		const [left, right] = splitClips(changing, held, 2.2).arrangement.tracks[0].clips
		const longer = trimClips(changing, held, "start", -0.5)
		for (const edit of [trimmed, longer]) {
			const now = only(edit.clips)
			expect(around(reads(now, edit.arrangement, 2.4) - before)).toBeCloseTo(0, 9)
		}
		expect(left.duration + right.duration).toBeCloseTo(2.6, 9)
		expect(around(reads(right, changing, 2.4) - before)).toBeCloseTo(0, 9)
		expect(only(longer.clips).start).toBe(0.5)
	})
	it("does not change what it is given, and shares the rest", () => {
		const copy = structuredClone(changing)
		const { arrangement } = trimClips(changing, new Set(changing.tracks[0].clips), "end", -1)
		expect(changing).toEqual(copy)
		expect(arrangement.tracks[1]).toBe(changing.tracks[1])
	})
	it("cannot be extended past their file", () => {
		const made = withClips(clip(5, 2, { offset: 1 }))
		const held = new Set(made.tracks[1].clips)
		expect(only(trimClips(made, held, "start", -4).clips)).toMatchObject({
			start: 4,
			offset: 0
		})
		expect(only(trimClips(made, held, "end", 90).clips).duration).toBe(9)
	})
	it("follow a deck's path when cut", () => {
		const map: [number, number][] = [
			[0, 0],
			[2, 4],
			[4, 5]
		]
		const made = withClips(clip(0, 4, { map, varispeed: true }))
		const [left, right] = splitClips(made, new Set(made.tracks[1].clips), 3).arrangement
			.tracks[1].clips
		expect(left.map).toEqual([
			[0, 0],
			[2, 4],
			[3, 4.5]
		])
		expect(right).toMatchObject({ offset: 4.5, start: 3 })
		expect(right.map).toEqual([
			[0, 0],
			[1, 0.5]
		])
	})
	it("move in beats: loops change length with the tempo, and one-shots do not", () => {
		const loop = only(
			moveClips(changing, new Set(changing.tracks[0].clips), { beats: 2 }).clips
		)
		// From beat 2 to beat 4, which is where 150 BPM begins
		expect(loop.start).toBeCloseTo(2, 9)
		expect(loop.duration).toBeCloseTo((6 * 60) / 150, 9)
		const shot = only(
			moveClips(changing, new Set(changing.tracks[1].clips), { beats: 9 }).clips
		)
		expect(shot.duration).toBe(1)
	})
	it("stop at bar one and the last track, and copies leave the originals", () => {
		const made = withClips(clip(1, 2), clip(5, 1))
		const [first, second] = made.tracks[1].clips
		const edit = moveClips(made, new Set([first, second]), {
			beats: -50,
			tracks: 3,
			copy: true
		})
		expect([...edit.clips!].map(({ start }) => start)).toEqual([0, 4])
		expect(edit.arrangement.tracks[1].clips).toHaveLength(4)
		const up = moveClips(made, new Set([first]), { beats: 0, tracks: -1 })
		expect(up.arrangement.tracks.map(({ clips }) => clips.length)).toEqual([1, 1])
	})
	it("never go into the exact recording of a DJ set", () => {
		const set = boothSet()
		const edit = moveClips(set, new Set(set.tracks[0].clips), { beats: 0, tracks: 1 })
		expect(edit.arrangement.tracks.map(({ clips }) => clips.length)).toEqual([1, 1])
	})
	it("play the same part backwards, and forwards again", () => {
		const made = withClips(clip(0, 2, { offset: 1 }))
		const turned = reverseClips(made, new Set(made.tracks[1].clips))
		expect(only(turned.clips)).toMatchObject({ reversed: true, offset: 7 })
		const back = reverseClips(turned.arrangement, new Set(turned.clips))
		expect(back.arrangement.tracks[1].clips).toEqual(made.tracks[1].clips)
	})
	it("slip within their file, and fade no further than they last", () => {
		const made = withClips(clip(0, 4, { offset: 3, fadeOut: 1 }))
		const held = new Set(made.tracks[1].clips)
		expect(only(slipClips(made, held, 1).clips).offset).toBe(2)
		expect(only(slipClips(made, held, -50).clips).offset).toBe(6)
		expect(only(fadeClips(made, held, "start", 50).clips).fadeIn).toBe(3)
	})
	it("paste at a time and track, keeping their distances", () => {
		const made = withClips(clip(1, 1), clip(3, 1))
		const copied = copyClips(made, new Set(made.tracks[1].clips))!
		const { tracks } = pasteClips(made, copied, 0, 10).arrangement
		expect(tracks[0].clips.map(({ start }) => start)).toEqual([10, 12])
	})
	it("leave the arrangement as long as it needs to be", () => {
		const made = withClips(clip(0, 4), clip(16, 2))
		const [, last] = made.tracks[1].clips
		// It had two seconds after its last clip
		expect(removeClips(made, new Set([last])).arrangement.duration).toBe(6)
		expect(moveClips(made, new Set([last]), { beats: 20 }).arrangement.duration).toBe(30)
	})
})

describe("crossfades", () => {
	const made = withClips(clip(0, 4), clip(4, 4))
	const [first, second] = made.tracks[1].clips
	const pull = (beats: number) =>
		withCrossfades(made, new Set([second]), (arrangement, clips) =>
			moveClips(arrangement, clips, { beats })
		)
	it("are made where clips come to overlap, at equal power", () => {
		const { arrangement } = pull(-2)
		const [fade] = crossfadesOf(arrangement.tracks[1].clips)
		expect(fade).toMatchObject({ start: 3, end: 4 })
		expect(fade.out).toMatchObject({ fadeOut: 1, curveOut: -2 })
		expect(fade.in).toMatchObject({ fadeIn: 1, curveIn: 2 })
	})
	it("go when the clips part, and come back with the curves they had", () => {
		const edit = pull(-2)
		const shaped = edit.arrangement.tracks[1].clips.map((one) => ({ ...one, curveIn: 4 }))
		const arrangement = withClips(...shaped)
		const apart = withCrossfades(arrangement, new Set([shaped[1]]), (now, clips) =>
			moveClips(now, clips, { beats: 6 })
		)
		const [a, b] = apart.arrangement.tracks[1].clips
		expect([a.fadeOut, b.fadeIn]).toEqual([0, 0])
		const again = withCrossfades(apart.arrangement, new Set([b]), (now, clips) =>
			moveClips(now, clips, { beats: -7 })
		)
		const [fade] = crossfadesOf(again.arrangement.tracks[1].clips)
		expect(fade.end - fade.start).toBeCloseTo(1.5, 9)
		expect(fade.in.curveIn).toBe(4)
	})
	it("leave alone clips that only meet, or that one covers", () => {
		expect(pull(0).arrangement.tracks[1].clips.map(({ fadeIn }) => fadeIn)).toEqual([0, 0])
		expect(first.fadeOut).toBe(0)
		const inside = withClips(clip(0, 8), clip(9, 1))
		const edit = withCrossfades(
			inside,
			new Set([inside.tracks[1].clips[1]]),
			(arrangement, clips) => moveClips(arrangement, clips, { beats: -8 })
		)
		expect(edit.arrangement.tracks[1].clips[0].fadeOut).toBe(0)
	})
})

describe("automation", () => {
	const [volume, pan] = parametersOf(changing.tracks[0])
	const lane: Lane = { track: 0, parameter: volume }
	it("adds points in order, moves them, and goes when the last is removed", () => {
		const first = addPoint(changing, lane, 2, 0.5)
		const second = addPoint(first.arrangement, lane, 1, 1)
		const { volumeEnvelope } = second.arrangement.tracks[0]
		expect(volumeEnvelope!.map(({ time }) => time)).toEqual([1, 2])
		// A point in between lands on the line
		expect(only(addPoint(second.arrangement, lane, 1.5).points).value).toBe(0.75)
		const moved = movePoints(second.arrangement, lane, new Set(volumeEnvelope), -5, 0)
		expect(moved.arrangement.tracks[0].volumeEnvelope).toMatchObject([
			{ time: 0, value: 1 },
			{ time: 1, value: 0.5 }
		])
		const gone = removePoints(second.arrangement, lane, new Set(volumeEnvelope))
		expect(gone.arrangement.tracks[0].volumeEnvelope).toBeNull()
	})
	it("draws values where a fader or dial would be", () => {
		for (const value of [0, 0.5, 1, 2]) {
			expect(volume.fromUnit(volume.toUnit(value))).toBeCloseTo(value, 9)
		}
		expect([pan.toUnit(-1), pan.toUnit(0), pan.toUnit(1)]).toEqual([1, 0.5, 0])
		expect([volume.format(1), pan.format(-0.5)]).toEqual(["0 dB", "50% left"])
	})
	it("shows only what a deck's mixer changed", () => {
		const { tracks } = boothSet()
		const eq = { high: [], mid: [], filter: [], low: [{ time: 0, value: -48, curve: 1 }] }
		expect(parametersOf({ ...tracks[0], eq }).map(({ id }) => id)).toEqual([
			"volume",
			"pan",
			"low"
		])
		expect(parametersOf(tracks[1])).toEqual([])
	})
})

it("survives a trip through REAPER", () => {
	const made = withClips(clip(0, 4), clip(4, 4))
	const [, second] = made.tracks[1].clips
	const faded = withCrossfades(made, new Set([second]), (arrangement, clips) =>
		moveClips(arrangement, clips, { beats: -2 })
	).arrangement
	const [volume, pan] = parametersOf(made.tracks[1])
	const quiet = addPoint(faded, { track: 1, parameter: volume }, 2, 0.5).arrangement
	const edited = addPoint(quiet, { track: 1, parameter: pan }, 3, -0.5).arrangement
	// The empty track does not come back
	const [back] = parseReaperArrangement(createReaperFromArrangement(edited), "a.rpp", {
		lengthOf: () => 10
	}).tracks
	const [fade] = crossfadesOf(back.clips)
	expect(fade).toMatchObject({ out: { curveOut: -2 }, in: { curveIn: 2 } })
	expect(fade.end - fade.start).toBeCloseTo(1, 6)
	expect(back.volumeEnvelope).toMatchObject([{ time: 2, value: 0.5 }])
	expect(back.panEnvelope).toMatchObject([{ time: 3, value: -0.5 }])
})

describe("undo", () => {
	let output: OutputTimeline, editing: Editing
	beforeEach(() => {
		vi.useFakeTimers()
		const gain = () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } })
		const context: any = { createGain: gain, currentTime: 0, sampleRate: 48000 }
		output = new OutputTimeline({ audioContext: context, keep: false })
		output.timeline.load(structuredClone(changing), [])
		editing = new Editing(output)
		return () => vi.useRealTimers()
	})
	const project = () => output.timeline.project!
	it("takes back a whole drag at once, with what was selected", () => {
		const before = project(),
			held = new Set(before.tracks[0].clips)
		editing.select({ clips: held })
		for (const beats of [1, 2, 3]) {
			editing.preview(moveClips(before, held, { beats }))
		}
		editing.commit("Move")
		const after = project()
		expect(after.tracks[0].clips[0].start).toBeGreaterThan(1)
		expect(output.timeline.edited).toBe(true)
		editing.undo()
		expect(project()).toBe(before)
		expect(editing.selection.clips).toBe(held)
		expect(output.timeline.edited).toBe(false)
		editing.redo()
		expect(project()).toBe(after)
		expect(editing.redoes).toBeUndefined()
	})
	it("covers levels too, without starting the sound again", () => {
		const edited = vi.spyOn(output, "edited")
		output.timeline.setTrack(0, { volume: 0.25 })
		editing.commit("Volume")
		expect(output.options.levels).toMatchObject([{ volume: 0.25 }, { volume: 1 }])
		editing.undo()
		expect(project().tracks[0].volume).toBe(1)
		expect(edited).not.toHaveBeenCalled()
	})
	it("cancels back to before the previews, and forgets when another project opens", () => {
		const before = project()
		editing.preview(addMarker(before, 1))
		editing.cancel()
		expect(project()).toBe(before)
		editing.run("Add track", addTrack(before, 0))
		expect(project().tracks.map(({ id }) => id)).toEqual([0, 2, 1])
		output.timeline.load(boothSet(), [])
		expect(editing.undoes).toBeUndefined()
	})
	it("puts levels back by track, wherever it has moved to", () => {
		output.timeline.setTrack(1, { volume: 0.5 })
		editing.run("Add track", addTrack(project(), 0))
		output.timeline.resetLevels()
		expect(project().tracks.map(({ volume }) => volume)).toEqual([1, 1, 1])
	})
	it("changes the version at another tempo to match", () => {
		const made = withClips(clip(2, 1))
		output.timeline.load(made, [])
		output.timeline.use(output.timeline.at(60))
		editing.run("Move", moveClips(made, new Set(made.tracks[1].clips), { beats: 4 }))
		expect(project().tracks[1].clips[0].start).toBe(4)
		expect(output.timeline.arrangement!.tracks[1].clips[0].start).toBe(8)
	})
})
