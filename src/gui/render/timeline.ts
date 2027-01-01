import type { Row } from "../layout.ts"
import { drawLane, drawProjectLane, drawVolumeOver } from "./automation.ts"
import { drawClips } from "./clips.ts"
import { drawGrid, drawRuler } from "./ruler.ts"
import { within, yOf, type Scene } from "./scene.ts"

/** Draw the part of an arrangement that is in view */
export function drawTimeline(scene: Scene): void {
	const { paint, layout, width, height, head, ruler, palette } = scene
	paint.font = palette.font
	paint.lineJoin = "round"
	drawGrid(scene)
	within(scene, [head, ruler, width - head, height - ruler], () => {
		for (const row of layout.rows) {
			const y = yOf(scene, row.y)
			if (y < height && y + row.height > ruler) {
				drawRow(scene, row, y)
			}
		}
		drawMarquee(scene)
	})
	drawRuler(scene)
}

function drawRow(scene: Scene, row: Row, y: number): void {
	const { paint, selection, width, head, palette } = scene
	const shade = row.kind === "track" && row.track === selection.track
	if (shade || row.kind !== "track") {
		paint.globalAlpha = shade ? 0.08 : 0.04
		paint.fillStyle = shade ? palette.accent : palette.ink
		paint.fillRect(head, y, width, row.height - 1)
		paint.globalAlpha = 1
	}
	paint.fillStyle = palette.line
	paint.fillRect(head, y + row.height - 1, width, 1)
	if (row.kind === "track") {
		drawClips(scene, row)
		drawVolumeOver(scene, row)
	} else if (row.kind === "automation") {
		drawLane(scene, row)
	} else {
		drawProjectLane(scene, row)
	}
}

function drawMarquee(scene: Scene): void {
	const { paint, marquee, palette, head } = scene
	if (marquee) {
		const { x, y, width, height } = marquee
		paint.fillStyle = paint.strokeStyle = palette.accent
		paint.globalAlpha = 0.15
		paint.fillRect(head + x, yOf(scene, y), width, height)
		paint.globalAlpha = 1
		paint.strokeRect(head + x + 0.5, yOf(scene, y) + 0.5, width, height)
	}
}
