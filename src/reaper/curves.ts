/** REAPER's fades and envelopes, measured from what it renders. See FORMAT.md. */
import { curveAt, envelopeAt, type ArrangementPoint } from "../arrangement.ts"

const mix = (a: number, b: number, amount: number) => a + (b - a) * amount
/** What a fade of each shape is before its curvature: straight, or a parabola, or smooth */
const base = (shape: number, x: number) => {
	switch (shape) {
		case 1:
			return 1 - (1 - x) ** 2
		case 5:
			return curveAt(4, x)
		case 5.1:
		case 6:
			return x < 0.5 ? 8 * x ** 4 : 1 - 8 * (1 - x) ** 4
		default:
			return x
	}
}
/** How far open a fade in is, 0 to 1, part way along it. A fade out is the same from its end,
 * with the curvature the other way.
 */
export function fadeAt(shape: number, curvature: number, x: number): number {
	const slow = shape === 2 ? x ** 2 : x ** 4
	const fast = shape === 2 ? 1 - (1 - x) ** 2 : 1 - (1 - x) ** 4
	return mix(base(shape, x), curvature > 0 ? slow : fast, Math.min(1, Math.abs(curvature)))
}

/** The arrangement curves, best first where two fit as well */
const CURVES = [1, 2, -2, 4, 3, -3]
/** The nearest of an arrangement's curves to one of REAPER's fades */
export function fadeCurve(shape: number, curvature: number, out = false): number {
	const wanted = (x: number) =>
		out ? 1 - fadeAt(shape, -curvature, 1 - x) : fadeAt(shape, curvature, x)
	let best = 1,
		least = Infinity
	for (const curve of CURVES) {
		let away = 0
		for (let i = 1; i < 16; i++) {
			away += (curveAt(curve, i / 16) - wanted(i / 16)) ** 2
		}
		if (away < least - 1e-9) {
			best = curve
			least = away
		}
	}
	return best
}

/** Cube roots of the gain at 32 even steps up a REAPER fader, from silence to +12 dB */
const FADER = [
	0, 0.0393, 0.0786, 0.118, 0.1573, 0.1968, 0.2364, 0.2761, 0.3161, 0.3564, 0.3971, 0.4382,
	0.4799, 0.5222, 0.5653, 0.6092, 0.6541, 0.7001, 0.7473, 0.7957, 0.8456, 0.8969, 0.9498, 1.0045,
	1.0609, 1.1191, 1.1793, 1.2415, 1.3058, 1.3723, 1.4409, 1.5117, 1.5849
]
function faderOf(gain: number): number {
	const root = Math.cbrt(Math.max(0, gain))
	const above = FADER.findIndex((value) => value >= root)
	if (above < 0) {
		return FADER.length - 1
	}
	return above && above - 1 + (root - FADER[above - 1]) / (FADER[above] - FADER[above - 1])
}
function gainOf(fader: number): number {
	const below = Math.min(FADER.length - 2, Math.floor(fader))
	return mix(FADER[below], FADER[below + 1], fader - below) ** 3
}

function bezier(tension: number, x: number): number {
	if (tension < 0) {
		return 1 - bezier(-tension, 1 - x)
	}
	const pull = Math.min(1, tension)
	const at = (s: number, control: number) => 3 * s * (1 - s) * control + s ** 3
	let low = 0,
		high = 1
	for (let i = 0; i < 24; i++) {
		const middle = (low + high) / 2
		if (at(middle, (1 + pull) / 2) < x) {
			low = middle
		} else {
			high = middle
		}
	}
	return at(low, (1 - pull) / 2)
}
/** REAPER's envelope shapes that an arrangement has too */
const SAME: Record<number, number> = { 0: 1, 1: 0, 2: 4 }
const between = (shape: number, tension: number, x: number) => {
	switch (shape) {
		case 3:
			return 1 - (1 - x) ** 3
		case 4:
			return x ** 3
		case 5:
			return bezier(tension, x)
		default:
			return curveAt(SAME[shape] ?? 1, x)
	}
}

export interface ReaperPoint {
	time: number
	value: number
	shape: number
	tension: number
}
const STEPS = 16
/** An envelope with the curves an arrangement lacks drawn as short straight lines. One with
 * `scaled` moves evenly along a fader rather than in gain, as REAPER's volume envelopes usually do.
 */
export function envelopePoints(points: ReaperPoint[], scaled = false): ArrangementPoint[] {
	return points.flatMap(({ time, value, shape, tension }, i): ArrangementPoint[] => {
		const next = points[i + 1]
		if (!next || next.value === value || shape === 1) {
			return [{ time, value, curve: shape === 1 ? 0 : 1 }]
		}
		if (!scaled && shape in SAME) {
			return [{ time, value, curve: SAME[shape] }]
		}
		const [a, b] = scaled ? [faderOf(value), faderOf(next.value)] : [value, next.value]
		return Array.from({ length: STEPS }, (_, step) => {
			const x = step / STEPS,
				at = mix(a, b, between(shape, tension, x))
			return {
				time: mix(time, next.time, x),
				value: step ? (scaled ? gainOf(at) : at) : value,
				curve: 1
			}
		})
	})
}

/** Envelopes that act one after another, as one */
export function multiplyEnvelopes(envelopes: ArrangementPoint[][]): ArrangementPoint[] | null {
	if (envelopes.length < 2) {
		return envelopes[0] ?? null
	}
	const value = (time: number) =>
		envelopes.reduce((product, points) => product * envelopeAt(points, time, 1), 1)
	const times = [...new Set(envelopes.flatMap((points) => points.map(({ time }) => time)))]
	times.sort((a, b) => a - b)
	return times.flatMap((time, i): ArrangementPoint[] => {
		const end = times[i + 1]
		const points = [{ time, value: value(time), curve: 1 }]
		if (end === undefined) {
			return points
		}
		for (let step = 1; step < 8; step++) {
			const at = mix(time, end, step / 8)
			points.push({ time: at, value: value(at), curve: 1 })
		}
		// Just short of the next point, which may jump
		const last = Math.max(time, end - 1e-6)
		points.push({ time: last, value: value(last), curve: 1 })
		return points.every((point) => point.value === points[0].value)
			? [{ ...points[0], curve: 0 }]
			: points
	})
}
