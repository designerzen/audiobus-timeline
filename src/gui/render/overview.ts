import { fitCanvas, type Palette } from "./scene.ts"

export interface OverviewScene {
	width: number
	height: number
	/** Loudness in equal slices, 0 to 1 */
	levels: readonly number[]
	/** Fractions of the whole */
	played: number
	loop?: [number, number]
	shown: [number, number]
	palette: Palette
}

/** Draw the whole arrangement as one waveform, with the playhead, the loop and the part in view */
export function drawOverview(canvas: HTMLCanvasElement, scene: OverviewScene): void {
	const { width, height, levels, played, loop, shown, palette } = scene
	const paint = fitCanvas(canvas, width, height)
	if (!paint) {
		return
	}
	const span = ([from, to]: [number, number], alpha: number, color: string) => {
		paint.globalAlpha = alpha
		paint.fillStyle = color
		paint.fillRect(from * width, 0, Math.max(1, (to - from) * width), height)
		paint.globalAlpha = 1
	}
	if (loop) {
		span(loop, 0.2, palette.accent)
	}
	const bar = width / (levels.length || 1)
	for (const [index, level] of levels.entries()) {
		const size = Math.max(1, Math.min(1, level) * (height - 4))
		paint.fillStyle = index / levels.length < played ? palette.accent : palette.ink
		paint.globalAlpha = 0.75
		paint.fillRect(index * bar, (height - size) / 2, Math.max(0.5, bar), size)
	}
	paint.globalAlpha = 1
	if (shown[1] - shown[0] < 0.999) {
		span(shown, 0.12, palette.ink)
		paint.strokeStyle = palette.ink
		const left = shown[0] * width
		paint.strokeRect(
			left + 0.5,
			0.5,
			Math.max(4, (shown[1] - shown[0]) * width) - 1,
			height - 1
		)
	}
	paint.fillStyle = palette.accent
	paint.fillRect(Math.round(played * width) - 1, 0, 2, height)
}
