import { envelopeAt, tempoMap } from "../../arrangement.ts"
import { parametersOf, pointsOf } from "../../editing/automation.ts"
import { trackColor } from "../../track-colors.ts"
import { unitToY } from "../capturing.ts"
import type { AutomationRow, Row, TrackRow } from "../layout.ts"
import { xOf, yOf, type Scene } from "./scene.ts"

const POINT = 4
/** Pixels apart that points must be, on average, to be drawn. A recorded fader has thousands. */
const POINT_GAP = 5

/** A line through a row, from how high it is at each time, 0 to 1 */
function traceLine(
	scene: Scene,
	row: Pick<Row, "y" | "height">,
	heightAt: (time: number) => number
) {
	const { head, width, range } = scene
	const line = new Path2D(),
		place = { y: yOf(scene, row.y), height: row.height }
	for (let x = head; x <= width; x++) {
		line.lineTo(x, unitToY(heightAt(range.toTime(x - head)), place))
	}
	return line
}
function shadeBelow({ paint, head, width }: Scene, line: Path2D, bottom: number): void {
	const shade = new Path2D(line)
	shade.lineTo(width, bottom)
	shade.lineTo(head, bottom)
	shade.closePath()
	const alpha = paint.globalAlpha
	paint.globalAlpha = alpha * 0.14
	paint.fill(shade)
	paint.globalAlpha = alpha
}

/** An automation lane: its curve, and its points where there is room for them */
export function drawLane(scene: Scene, row: AutomationRow): void {
	const { paint, arrangement, selection, target, palette, range } = scene
	const { parameter, track } = row
	const points = pointsOf(arrangement, row)
	const color = trackColor(track),
		top = yOf(scene, row.y)
	const line = traceLine(scene, row, (time) =>
		parameter.toUnit(envelopeAt(points, time, parameter.rest))
	)
	paint.fillStyle = paint.strokeStyle = color
	shadeBelow(scene, line, top + row.height - 1)
	const own = selection.lane?.track === track && selection.lane.parameter.id === parameter.id
	const held = target?.type === "line" && target.row.y === row.y
	paint.lineWidth = held ? 2.5 : 1.5
	paint.globalAlpha = points.length ? 1 : 0.5
	paint.stroke(line)
	paint.globalAlpha = 1
	paint.lineWidth = 1

	const seen = points.filter(({ time }) => time >= range.start && time <= range.end)
	const crowded = seen.length * POINT_GAP > range.width
	for (const point of seen) {
		const selected = own && selection.points.has(point)
		if (crowded && !selected) {
			continue
		}
		const x = xOf(scene, point.time),
			y = unitToY(parameter.toUnit(point.value), { y: top, height: row.height })
		const pointed = target?.type === "point" && target.point === point
		paint.beginPath()
		paint.arc(x, y, selected || pointed ? POINT + 1 : POINT, 0, Math.PI * 2)
		paint.fillStyle = selected ? palette.ink : palette.surface
		paint.strokeStyle = selected ? palette.ink : color
		paint.fill()
		paint.stroke()
		if (selected || pointed) {
			const words = parameter.format(point.value)
			const over = y - 9 > top + 9
			const left = x + 8 + paint.measureText(words).width > scene.width
			paint.fillStyle = palette.ink
			paint.textAlign = left ? "right" : "left"
			paint.fillText(words, left ? x - 8 : x + 8, over ? y - 5 : y + 13)
			paint.textAlign = "left"
		}
	}
}

/** Volume over a track's clips, so a mix can be read with its automation lanes closed */
export function drawVolumeOver(scene: Scene, row: TrackRow): void {
	const { arrangement, layout, paint, palette } = scene
	const track = arrangement.tracks[row.track]
	const [volume] = parametersOf(track)
	const points = volume?.read(track)
	if (!points?.length || layout.isOpen(row.track)) {
		return
	}
	paint.strokeStyle = palette.ink
	paint.globalAlpha = 0.7
	paint.stroke(
		traceLine(scene, row, (time) => volume.toUnit(envelopeAt(points, time, volume.rest)))
	)
	paint.globalAlpha = 1
}

/** The tempo map, or a DJ set's crossfader. Neither can be edited. */
export function drawProjectLane(scene: Scene, row: Row): void {
	const { paint, arrangement, palette, head, width } = scene
	const bottom = yOf(scene, row.y) + row.height - 1
	paint.fillStyle = paint.strokeStyle = palette.accent
	if (row.kind === "tempo") {
		const { tempos, ppq } = arrangement
		const speeds = tempos.map(({ bpm }) => bpm)
		const low = Math.min(...speeds),
			high = Math.max(...speeds)
		const map = tempoMap(tempos, ppq)
		// Kept off the bottom, as the slowest tempo is not none
		const line = traceLine(
			scene,
			row,
			(time) => 0.2 + (0.8 * (map.bpm(time) - low)) / (high - low || 1)
		)
		shadeBelow(scene, line, bottom)
		paint.stroke(line)
		paint.fillStyle = palette.ink
		let free = head
		for (const { time, bpm } of tempos) {
			const x = Math.max(head, xOf(scene, time)),
				words = `${Number(bpm.toFixed(2))}`
			if (x >= free && x < width && xOf(scene, time) >= head) {
				paint.fillText(words, x + 4, bottom - 5)
				free = x + paint.measureText(words).width + 12
			}
		}
	} else if (row.kind === "crossfader") {
		const places = arrangement.booth!.map(({ time, routing }) => ({
			time,
			// The first deck is at the top
			value: 1 - routing.position / 100,
			curve: 1
		}))
		const line = traceLine(scene, row, (time) => envelopeAt(places, time, 0.5))
		paint.globalAlpha = 0.35
		paint.fillRect(head, bottom - row.height / 2, width, 1)
		paint.globalAlpha = 1
		paint.stroke(line)
	}
}
