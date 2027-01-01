/** What can be automated on a track, and edits to it */
import {
	envelopeAt,
	type ArrangementPoint,
	type ArrangementTrack,
	type AudioArrangement
} from "../arrangement.ts"
import { byTime, type Edit } from "./edit.ts"

/** Something that changes over time on a track. A unit, 0 to 1, is how high a value is drawn. */
export interface Parameter {
	id: string
	name: string
	/** Its value where it has no points */
	rest: number
	read(track: ArrangementTrack): ArrangementPoint[] | null | undefined
	write(track: ArrangementTrack, points: ArrangementPoint[]): ArrangementTrack
	toUnit(value: number): number
	fromUnit(unit: number): number
	format(value: number): string
}

const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)}`
export function formatGain(value: number): string {
	const decibels = 20 * Math.log10(Math.abs(value))
	return decibels < -60 ? "−∞ dB" : `${signed(Number(decibels.toFixed(1)))} dB`
}
function formatPan(value: number): string {
	const amount = Math.round(value * 100)
	return amount ? `${Math.abs(amount)}% ${amount < 0 ? "left" : "right"}` : "Centre"
}

const clamp = (unit: number) => Math.min(1, Math.max(0, unit))
const linear = (min: number, max: number) => ({
	toUnit: (value: number) => clamp((value - min) / (max - min)),
	fromUnit: (unit: number) => min + clamp(unit) * (max - min)
})
/** The top of a gain lane: +6 dB */
const LOUDEST = 2
const gain = {
	rest: 1,
	// Squared, as faders are, to give quiet levels room
	toUnit: (value: number) => clamp(Math.sqrt(Math.max(0, value) / LOUDEST)),
	fromUnit: (unit: number) => clamp(unit) ** 2 * LOUDEST,
	format: formatGain
}

const VOLUME: Parameter = {
	id: "volume",
	name: "Volume",
	...gain,
	read: (track) => track.volumeEnvelope,
	write: (track, points) => ({ ...track, volumeEnvelope: points.length ? points : null })
}
const PAN: Parameter = {
	id: "pan",
	name: "Pan",
	rest: 0,
	// Left is at the top, as in REAPER
	...linear(1, -1),
	format: formatPan,
	read: (track) => track.panEnvelope,
	write: (track, points) => ({ ...track, panEnvelope: points.length ? points : null })
}

// A DJ deck has a mixer channel and effects of its own

const STEM: Parameter = {
	id: "stem",
	name: "Stem level",
	...gain,
	read: (track) => track.stemEnvelope,
	write: (track, points) => ({ ...track, stemEnvelope: points })
}
type Band = keyof NonNullable<ArrangementTrack["eq"]>
type Effect = keyof NonNullable<ArrangementTrack["effects"]>
const band = (key: Band, name: string): Parameter => ({
	id: key,
	name,
	rest: 0,
	// A kill switch takes a band down by 48 dB
	...linear(-48, 24),
	format: (value) => `${signed(Number(value.toFixed(1)))} dB`,
	read: (track) => track.eq?.[key],
	write: (track, points) => ({ ...track, eq: { ...track.eq!, [key]: points } })
})
const effect = (key: Effect, name: string, rest = 0): Parameter => ({
	id: key,
	name,
	rest,
	...linear(0, 100),
	format: (value) => `${Math.round(value)}%`,
	read: (track) => track.effects?.[key],
	write: (track, points) => ({ ...track, effects: { ...track.effects!, [key]: points } })
})
const DECK: Parameter[] = [
	STEM,
	band("high", "Treble"),
	band("mid", "Mid"),
	band("low", "Bass"),
	{
		...band("filter", "Filter"),
		...linear(-100, 100),
		format(value) {
			const amount = Math.round(value)
			return amount ? `${amount < 0 ? "Low" : "High"}-pass ${Math.abs(amount)}%` : "Off"
		}
	},
	effect("cut", "Cut", 100),
	effect("echo", "Echo"),
	{
		...effect("delay", "Echo time"),
		// As long as an echo can be
		...linear(0, 1),
		format: (value) => `${Math.round(value * 1000)} ms`
	},
	effect("space", "Space")
]

/** What to show of a track's automation: its volume and pan, and whatever a deck's mixer changed */
export function parametersOf(track: ArrangementTrack): Parameter[] {
	if (track.recording) {
		return []
	}
	const changed = DECK.filter((parameter) =>
		parameter.read(track)?.some(({ value }) => Math.abs(value - parameter.rest) > 1e-6)
	)
	return [VOLUME, PAN, ...changed]
}

/** One parameter of one track */
export interface Lane {
	track: number
	parameter: Parameter
}
export const pointsOf = ({ tracks }: AudioArrangement, { track, parameter }: Lane) =>
	parameter.read(tracks[track]) ?? []

export type PointSet = ReadonlySet<ArrangementPoint>

function setPoints(
	arrangement: AudioArrangement,
	{ track, parameter }: Lane,
	points: ArrangementPoint[]
): AudioArrangement {
	const tracks = [...arrangement.tracks]
	tracks[track] = parameter.write(tracks[track], points.sort(byTime))
	return { ...arrangement, tracks }
}
function replace(
	arrangement: AudioArrangement,
	lane: Lane,
	points: PointSet,
	make: (point: ArrangementPoint) => ArrangementPoint
): Edit {
	const made: ArrangementPoint[] = []
	const next = pointsOf(arrangement, lane).map((point) => {
		if (!points.has(point)) {
			return point
		}
		const other = make(point)
		made.push(other)
		return other
	})
	return { arrangement: setPoints(arrangement, lane, next), points: made }
}

/** Add a point, on the line that is there unless given a value */
export function addPoint(
	arrangement: AudioArrangement,
	lane: Lane,
	time: number,
	value?: number
): Edit {
	const points = pointsOf(arrangement, lane)
	const before = points.filter((point) => point.time <= time).at(-1)
	const point: ArrangementPoint = {
		time: Math.max(0, time),
		value: value ?? envelopeAt(points, time, lane.parameter.rest),
		curve: before?.curve ?? 1
	}
	return { arrangement: setPoints(arrangement, lane, [...points, point]), points: [point] }
}
/** Move points by seconds, and by units of height */
export function movePoints(
	arrangement: AudioArrangement,
	lane: Lane,
	points: PointSet,
	seconds: number,
	units: number
): Edit {
	const { toUnit, fromUnit } = lane.parameter
	const by = Math.max(seconds, -Math.min(...[...points].map(({ time }) => time)))
	return replace(arrangement, lane, points, (point) => ({
		...point,
		time: point.time + by,
		value: units ? fromUnit(toUnit(point.value) + units) : point.value
	}))
}
export const changePoints = (
	arrangement: AudioArrangement,
	lane: Lane,
	points: PointSet,
	change: Partial<Pick<ArrangementPoint, "value" | "curve">>
): Edit => replace(arrangement, lane, points, (point) => ({ ...point, ...change }))

export const removePoints = (
	arrangement: AudioArrangement,
	lane: Lane,
	points: PointSet
): Edit => ({
	arrangement: setPoints(
		arrangement,
		lane,
		pointsOf(arrangement, lane).filter((point) => !points.has(point))
	)
})
