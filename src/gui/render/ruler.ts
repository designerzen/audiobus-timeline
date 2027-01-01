import { gridLines, rulerLines } from "../../grid.ts"
import { within, xOf, type Scene } from "./scene.ts"

/** Heights from the top of the ruler: sections, then the loop, then numbers */
export const SECTIONS = 22
export const LOOP_TOP = 24
export const LOOP_HEIGHT = 8

const linesOf = ({ arrangement, range }: Scene) =>
	rulerLines(arrangement, range.zoom, range.start, range.end)

/** Lines behind the clips: the grid faintly, and what the ruler numbers more strongly */
export function drawGrid(scene: Scene): void {
	const { paint, palette, grid, range, ruler, height, head } = scene
	const draw = (time: number, alpha: number) => {
		const x = Math.round(xOf(scene, time))
		if (x >= head) {
			paint.globalAlpha = alpha
			paint.fillRect(x, ruler, 1, height)
		}
	}
	paint.fillStyle = palette.line
	if (grid) {
		for (const time of gridLines(grid, range.zoom, range.start, range.end)) {
			draw(time, 0.45)
		}
	}
	for (const [, time] of linesOf(scene)) {
		draw(time, 1)
	}
	paint.globalAlpha = 1
}

/** Sections, the part that repeats, and bars or the time. It covers rows scrolled beneath it. */
export function drawRuler(scene: Scene): void {
	const { paint, palette, width, height, head, ruler, loop } = scene
	const { ink, line, surface, accent } = palette
	paint.fillStyle = surface
	paint.fillRect(0, 0, width, ruler)
	if (loop) {
		const from = Math.max(head, xOf(scene, loop[0])),
			to = Math.min(width, xOf(scene, loop[1]))
		if (to > from) {
			paint.fillStyle = accent
			paint.globalAlpha = 0.07
			paint.fillRect(from, ruler, to - from, height)
			paint.globalAlpha = 0.45
			paint.fillRect(from, LOOP_TOP, to - from, LOOP_HEIGHT)
			paint.globalAlpha = 1
			for (const edge of loop) {
				const x = xOf(scene, edge)
				if (x >= head && x <= width) {
					paint.fillRect(x - 1.5, LOOP_TOP - 1, 3, LOOP_HEIGHT + 2)
				}
			}
		}
	}
	paint.fillStyle = line
	paint.fillRect(0, ruler - 1, width, 1)
	for (const [label, time] of linesOf(scene)) {
		const x = Math.round(xOf(scene, time))
		if (x >= head) {
			paint.fillStyle = line
			paint.fillRect(x, LOOP_TOP + LOOP_HEIGHT, 1, ruler - LOOP_TOP - LOOP_HEIGHT)
			paint.fillStyle = ink
			paint.fillText(label, x + 4, ruler - 5)
		}
	}
	drawSections(scene)
}

function drawSections(scene: Scene): void {
	const { paint, palette, arrangement, width, head } = scene
	const { sections, duration } = arrangement
	for (const [index, section] of sections.entries()) {
		const x = xOf(scene, section.start),
			end = xOf(scene, section.end ?? sections[index + 1]?.start ?? duration)
		if (x > width || Math.max(end, x + 2) < head) {
			continue
		}
		const from = Math.max(head, x)
		paint.fillStyle = palette.accent
		if (section.end !== null) {
			paint.globalAlpha = 0.18
			paint.fillRect(from, 2, Math.max(0, end - from - 1), SECTIONS - 4)
			paint.globalAlpha = 1
		}
		if (x >= head) {
			paint.fillRect(x, 2, 2, SECTIONS - 4)
		}
		within(scene, [from, 0, Math.max(end, x + 60) - from - 4, SECTIONS], () => {
			paint.fillStyle = palette.ink
			paint.fillText(section.name, from + 6, 15)
		})
	}
}
