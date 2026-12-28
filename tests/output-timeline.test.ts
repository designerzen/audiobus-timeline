import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AudioArrangement } from "../src/arrangement.ts"
import { createMixFile } from "../src/mix-file.ts"
import { OutputTimeline, type OutputTimelineOptions } from "../src/output-timeline.ts"
import type { StartOptions } from "../src/player.ts"
import { boothSet } from "./fixtures/set.ts"
import { changing } from "./fixtures/changing.ts"

/** Two minutes at 120 BPM, so 240 quarter notes */
const steady = (): AudioArrangement => ({
	...structuredClone(changing),
	tempos: [{ tick: 0, time: 0, bpm: 120 }],
	sections: [{ name: "Verse", start: 8, end: 16 }],
	duration: 120
})

let context: any, starts: { from: number; when?: number; bpm: number }[]
let heard: { from: number; when: number } | undefined
beforeEach(() => {
	starts = []
	heard = undefined
	const gain = () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } })
	context = { createGain: gain, currentTime: 0, sampleRate: 48000, resume: vi.fn() }
})
/** A device whose player says what it was told, rather than making sound */
function device(arrangement = steady(), options: Partial<OutputTimelineOptions> = {}) {
	const output = new OutputTimeline({ audioContext: context, keep: false, ...options })
	const { timeline } = output
	const { player } = timeline
	timeline.load(arrangement, [])
	vi.spyOn(player, "start").mockImplementation(
		async (from: number, { when, arrangement: at }: StartOptions = {}) => {
			starts.push({ from, when, bpm: at!.tempos[0].bpm })
			heard = { from, when: when ?? context.currentTime }
			return true
		}
	)
	vi.spyOn(player, "timeAt").mockImplementation((when) =>
		heard ? heard.from + when - heard.when : undefined
	)
	vi.spyOn(player, "stop").mockImplementation(() => {
		heard = undefined
	})
	return output
}
/** Run a transport for some sixteenths, from a step and a time on the audio clock */
async function run(output: OutputTimeline, from: number, ticks: number, bpm = 120, at = 0) {
	const stepDuration = 15 / bpm
	for (let i = 0; i < ticks; i++) {
		output.onClockTick({ step: from + i, bpm, stepDuration, triggerAt: at + i * stepDuration })
		await Promise.resolve()
		await Promise.resolve()
	}
	return at + ticks * stepDuration
}

describe("with the transport", () => {
	it("starts on its first tick and then plays on", async () => {
		await run(device(), 0, 64, 120, 5)
		expect(starts).toEqual([{ from: 0, when: 5, bpm: 120 }])
	})
	it("keeps to its tempo, and moves to a new one once it holds", async () => {
		const output = device()
		const end = await run(output, 0, 32, 100)
		expect(starts).toEqual([{ from: 0, when: 0, bpm: 100 }])
		await run(output, 32, 3, 90, end)
		expect(starts).toHaveLength(1)
		await run(output, 35, 1, 90, end + 0.5)
		// Eight and three quarter beats in, at 90 BPM
		expect(starts[1]).toMatchObject({ bpm: 90 })
		expect(starts[1].from).toBeCloseTo((35 / 4) * (60 / 90), 6)
	})
	it("ignores a tempo that only wavers", async () => {
		const output = device()
		const end = await run(output, 0, 8)
		await run(output, 8, 8, 120.1, end)
		expect(starts).toHaveLength(1)
	})
	it("follows a jump, and puts right a slip", async () => {
		const output = device()
		await run(output, 0, 8)
		await run(output, 64, 4, 120, 1)
		expect(starts[1]).toEqual({ from: 8, when: 1, bpm: 120 })
		// The clock runs 50 ms late from here
		await run(output, 68, 4, 120, 1.55)
		expect(starts).toHaveLength(3)
		expect(starts[2].from).toBeCloseTo(69 / 8, 6)
	})
	it("plays from the place chosen, and returns there when stopped", async () => {
		const output = device()
		output.seek(10)
		await run(output, 0, 8)
		expect(starts[0].from).toBe(10)
		output.stopClock()
		await run(output, 0, 1, 120, 9)
		expect(starts[1]).toMatchObject({ from: 10, when: 9 })
	})
	it("starts from the place chosen while stopped, whatever step the transport is at", async () => {
		const output = device()
		await run(output, 0, 8)
		output.stopClock()
		output.seek(20)
		await run(output, 8, 2, 120, 5)
		expect(starts[1]).toMatchObject({ from: 20, when: 5 })
		// Paused and resumed, it carries on
		output.stopClock()
		await run(output, 10, 1, 120, 9)
		expect(starts[2]).toMatchObject({ from: 20.25, when: 9 })
	})
	it("starts at the next bar when opened while the transport runs", async () => {
		const output = device()
		const end = await run(output, 0, 21)
		const file = await createMixFile(steady(), [])
		await output.open([new File([file], "new.awmix")])
		starts.length = 0
		await run(output, 21, 20, 120, end)
		expect(starts).toEqual([{ from: 0, when: 4, bpm: 120 }])
	})
	it("moves while it runs, and stays in time from the new place", async () => {
		const output = device()
		const end = await run(output, 0, 8)
		output.seek(30)
		await run(output, 8, 16, 120, end)
		expect(starts.map(({ from }) => from)).toEqual([0, 30])
	})
	it("repeats the section being heard without losing time", async () => {
		const output = device()
		output.seek(9)
		const end = await run(output, 0, 8)
		output.repeat(true)
		expect(output.timeline.loop).toEqual([16, 32])
		const again = starts.length
		await run(output, 8, 4, 120, end)
		expect(starts).toHaveLength(again)
	})
	it("pauses on its own and joins back in", async () => {
		const output = device()
		vi.spyOn(output.timeline.player, "playing", "get").mockImplementation(() => !!heard)
		const end = await run(output, 0, 8)
		output.toggle()
		expect(heard).toBeUndefined()
		await run(output, 8, 8, 120, end)
		expect(starts).toHaveLength(1)
		output.toggle()
		expect(starts[1].from).toBeCloseTo(15 / 8, 6)
	})
	it("stays silent past the end", async () => {
		await run(device(), 2000, 8)
		expect(starts).toHaveLength(0)
	})
})

describe("at its own tempo", () => {
	it("starts with the transport and runs free", async () => {
		const output = device(structuredClone(changing), { follow: false })
		await run(output, 0, 16, 90, 2)
		expect(starts).toEqual([{ from: 0, when: 2, bpm: 120 }])
	})
	it("is all a DJ set can do", async () => {
		const output = device(boothSet(), { follow: true })
		expect(output.follow).toBe(false)
		await run(output, 0, 16, 90)
		await run(output, 16, 16, 100, 2)
		expect(starts).toHaveLength(1)
	})
	it("carries on from the same beat when told to follow", async () => {
		const output = device(steady(), { follow: false })
		await run(output, 0, 9, 60)
		// Two seconds of its own 120 BPM is four beats, which are four seconds at 60
		output.follow = true
		expect(starts[1]).toMatchObject({ bpm: 60 })
		expect(starts[1].from).toBeCloseTo(4, 6)
	})
})

it("notes its settings for the host, but not the project itself", () => {
	const output = device()
	const saved = vi.fn()
	output.addEventListener("configurationChanged", saved)
	output.timeline.setTrack(0, { volume: 0.5, mute: true })
	output.commit()
	output.seek(8)
	expect(saved).toHaveBeenCalledTimes(2)
	expect(output.options).toMatchObject({
		start: 16,
		levels: [
			{ volume: 0.5, mute: true },
			{ volume: 1, mute: false }
		]
	})
	expect(JSON.stringify({ ...output.options, audioContext: 0 }).length).toBeLessThan(500)
})
it("leaves nothing for a host to bring back once its project is removed", async () => {
	const output = device(steady(), { project: "saved", title: "Saved", start: 4, keep: false })
	await output.forget()
	expect(output.options).toMatchObject({
		project: null,
		title: null,
		levels: null,
		heard: null,
		start: null,
		loop: null
	})
})
it("needs an audio context", () => {
	expect(() => new OutputTimeline({} as OutputTimelineOptions)).toThrow("audio context")
})
