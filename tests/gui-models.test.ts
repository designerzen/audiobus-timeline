import { describe, expect, it } from "vitest"
import type { AudioArrangement } from "../src/arrangement.ts"
import { addPoint, parametersOf } from "../src/editing/automation.ts"
import { gridAt, rulerLines } from "../src/grid.ts"
import { TimelineCapturing, unitToY } from "../src/gui/capturing.ts"
import { LaneLayout } from "../src/gui/layout.ts"
import { TimelineRange } from "../src/gui/range.ts"
import { Snapping } from "../src/gui/snapping.ts"
import { changing } from "./fixtures/changing.ts"
import { boothSet } from "./fixtures/set.ts"

function models(arrangement: AudioArrangement, width = 1000) {
	const range = new TimelineRange(),
		layout = new LaneLayout()
	range.resize(width, arrangement.duration)
	layout.update(arrangement)
	const capturing = new TimelineCapturing(range, layout, () => arrangement)
	return { range, layout, capturing, snapping: new Snapping(range, () => arrangement) }
}

describe("range", () => {
	it("fits, and then zooms about a place that stays still", () => {
		const { range } = models({ ...changing, duration: 100 })
		expect(range.toX(100)).toBeCloseTo(988)
		const time = range.toTime(300)
		range.scale(5, 300)
		expect(range.toTime(300)).toBeCloseTo(time, 9)
		expect(range.fitted).toBe(false)
		range.scale(0.001)
		expect([range.fitted, range.left]).toEqual([true, 0])
	})
	it("stays in bounds, and shows what it is asked to", () => {
		const { range } = models({ ...changing, duration: 100 })
		range.show(40, 50)
		expect(range.start).toBeLessThan(40)
		expect(range.end).toBeGreaterThan(50)
		range.left = -50
		expect(range.left).toBe(0)
		range.left = 1e9
		expect(range.left).toBe(range.size - range.width)
	})
})
describe("grid", () => {
	it("follows the tempo map", () => {
		const grid = gridAt(changing, 1 / 4, 100, 0)!
		expect([0, 4, 5].map((beat) => grid.toTime(beat * grid.step))).toEqual([0, 2, 2.4])
	})
	it("gets finer with zoom, and goes by the clock without bars", () => {
		const smart = (zoom: number) => gridAt(changing, "smart", zoom, 0)!.step / changing.ppq
		expect([smart(5), smart(30), smart(300)]).toEqual([4, 1, 0.125])
		expect(gridAt(boothSet(), "smart", 100, 0)!.step).toBe(0.5)
		expect([...rulerLines(boothSet(), 500, 0, 0.25)].map(([label]) => label)).toEqual([
			"0:00.0",
			"0:00.1",
			"0:00.2"
		])
	})
	it("snaps to it, or to an edge that is nearer, but not to what is moving", () => {
		const { snapping } = models(changing)
		snapping.unit = "bar"
		expect(snapping.snap(1.7)).toBe(2)
		expect(snapping.snap(1.01)).toBe(1)
		expect(snapping.snap(1.01, new Set(changing.tracks[0].clips))).toBe(2)
		snapping.unit = "off"
		expect(snapping.snap(1.7)).toBe(1.7)
		snapping.unit = 1 / 4
		expect(snapping.step(2, 1)).toBeCloseTo(2.4, 9)
		expect(snapping.step(2, -1)).toBeCloseTo(1.5, 9)
	})
})
describe("rows", () => {
	it("put a project's own lanes first, and automation under its track", () => {
		const { layout } = models(changing)
		layout.toggle(0)
		expect(layout.rows.map(({ kind }) => kind)).toEqual([
			"tempo",
			"track",
			"automation",
			"automation",
			"track"
		])
		expect(layout.at(layout.rows[3].y + 1)).toBe(layout.rows[3])
		expect(layout.trackAt(layout.rows[3].y + 1)).toBe(0)
		expect(layout.at(layout.height)).toBeUndefined()
	})
	it("show a DJ set's crossfader", () => {
		expect(models(boothSet()).layout.rows[0]).toMatchObject({ kind: "crossfader" })
	})
})
describe("capturing", () => {
	it("finds a clip's parts where they are drawn", () => {
		const made = structuredClone(changing)
		made.tracks[0].clips[0].fadeIn = 0.5
		const { range, layout, capturing } = models(made)
		const { y } = layout.rowOf(0)!
		const part = (time: number, down: number) => {
			const held = capturing.capture(range.toX(time), y + down)
			return held.type === "clip" ? held.part : held.type
		}
		expect(part(1, 40)).toBe("start")
		expect(part(3.6, 40)).toBe("end")
		expect(part(1.5, 8)).toBe("fade-in")
		expect(part(1.5, 40)).toBe("body")
		expect(part(3.59, 8)).toBe("fade-out")
		expect(part(0.5, 40)).toBe("empty")
	})
	it("finds points, and the line between them", () => {
		const [volume] = parametersOf(changing.tracks[0])
		const lane = { track: 0, parameter: volume }
		const one = addPoint(changing, lane, 1, 1).arrangement
		const made = addPoint(one, lane, 3, 1).arrangement
		const { range, layout, capturing } = models(made)
		layout.toggle(0)
		const row = layout.rows.find(({ kind }) => kind === "automation")!
		const level = unitToY(volume.toUnit(1), row)
		expect(capturing.capture(range.toX(1) + 3, level).type).toBe("point")
		expect(capturing.capture(range.toX(2), level + 3)).toMatchObject({
			type: "line",
			between: made.tracks[0].volumeEnvelope!
		})
		expect(capturing.capture(range.toX(2), level + 20).type).toBe("empty")
	})
})
