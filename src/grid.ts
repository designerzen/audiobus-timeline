/** Where bars, beats and seconds fall */
import { tempoMap, type AudioArrangement } from "./arrangement.ts"
import { clockTime } from "./clock-time.ts"

const CLOCK_STEPS = [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
const LINE_GAP = 46

/** Whether an arrangement has bars. Each deck of a DJ set has a tempo of its own, and the tempo of
 * a plain recording is not known, so those go by the clock.
 */
export const hasBars = ({ booth, plain }: AudioArrangement) => !booth && !plain

const ticksInBar = ({ ppq, meter }: AudioArrangement) =>
	(ppq * 4 * meter.numerator) / meter.denominator

/** Seconds, in tenths or hundredths where lines are that close */
function clockLabel(time: number, step: number): string {
	const places = step < 0.1 ? 2 : step < 1 ? 1 : 0
	const rounded = Number(time.toFixed(places))
	return places
		? `${clockTime(rounded)}${(rounded % 1).toFixed(places).slice(1)}`
		: clockTime(rounded)
}

/** Lines far enough apart to read, and what each is called */
export function* rulerLines(
	arrangement: AudioArrangement,
	zoom: number,
	from: number,
	to: number
): Generator<[string, number]> {
	if (!hasBars(arrangement)) {
		const step = CLOCK_STEPS.find((seconds) => seconds * zoom >= LINE_GAP) ?? 3600
		for (let n = Math.max(0, Math.floor(from / step)); n * step <= to; n++) {
			yield [clockLabel(n * step, step), n * step]
		}
		return
	}
	const { tempos, ppq } = arrangement
	const map = tempoMap(tempos, ppq),
		bar = ticksInBar(arrangement)
	const pixels = (ticks: number) => ((ticks * 60) / ppq / map.bpm(from)) * zoom
	const beats = arrangement.meter.numerator
	if (pixels(bar / beats) >= LINE_GAP) {
		for (let n = Math.max(0, Math.floor((map.tick(from) / bar) * beats)); ; n++) {
			const time = map.seconds((n * bar) / beats)
			if (time > to) {
				return
			}
			const beat = n % beats
			yield [`${Math.floor(n / beats) + 1}${beat ? `.${beat + 1}` : ""}`, time]
		}
	}
	let step = 1
	while (pixels(step * bar) < LINE_GAP) {
		step *= 2
	}
	for (let n = Math.max(0, Math.floor(map.tick(from) / bar / step) * step); ; n += step) {
		const time = map.seconds(n * bar)
		if (time > to) {
			return
		}
		yield [String(n + 1), time]
	}
}

/** Divisions of time to line things up with. Those of a note are fractions of a whole one. */
export type GridUnit = "smart" | "bar" | "off" | number
export const GRID_UNITS: { name: string; unit: GridUnit }[] = [
	{ name: "Smart", unit: "smart" },
	{ name: "Bar", unit: "bar" },
	{ name: "1/2", unit: 1 / 2 },
	{ name: "1/4", unit: 1 / 4 },
	{ name: "1/8", unit: 1 / 8 },
	{ name: "1/8 triplet", unit: 1 / 12 },
	{ name: "1/16", unit: 1 / 16 },
	{ name: "1/16 triplet", unit: 1 / 24 },
	{ name: "1/32", unit: 1 / 32 },
	{ name: "Off", unit: "off" }
]
const SMART_GAP = 12
const SMART_NOTES = [1 / 64, 1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2]

/** An even grid, in ticks where there are bars and in seconds where there are not */
export interface Grid {
	step: number
	toTime(position: number): number
	fromTime(time: number): number
}
/** The grid at a place and zoom. Smart picks the finest that can still be told apart. */
export function gridAt(
	arrangement: AudioArrangement,
	unit: GridUnit,
	zoom: number,
	time: number
): Grid | undefined {
	if (unit === "off") {
		return undefined
	}
	if (!hasBars(arrangement)) {
		const smart = CLOCK_STEPS.find((seconds) => seconds * zoom >= SMART_GAP) ?? 3600
		const step = unit === "smart" ? smart : unit === "bar" ? 1 : unit
		return { step, toTime: (position) => position, fromTime: (at) => at }
	}
	const { tempos, ppq } = arrangement
	const map = tempoMap(tempos, ppq),
		bar = ticksInBar(arrangement)
	const pixels = (ticks: number) => ((ticks * 60) / ppq / map.bpm(time)) * zoom
	const note = (fraction: number) => fraction * 4 * ppq
	const smart = SMART_NOTES.map(note).find((ticks) => ticks < bar && pixels(ticks) >= SMART_GAP)
	const step = unit === "smart" ? (smart ?? bar) : unit === "bar" ? bar : note(unit)
	return { step, toTime: map.seconds, fromTime: map.tick }
}
/** Lines of a grid, unless they are too close to see between */
export function* gridLines(
	{ step, toTime, fromTime }: Grid,
	zoom: number,
	from: number,
	to: number
): Generator<number> {
	const first = Math.max(0, Math.floor(fromTime(from) / step))
	if ((toTime((first + 1) * step) - toTime(first * step)) * zoom < SMART_GAP / 2) {
		return
	}
	for (let n = first; ; n++) {
		const time = toTime(n * step)
		if (time > to) {
			return
		}
		yield time
	}
}
