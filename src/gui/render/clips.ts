import { curveAt, sounding, type ArrangementClip } from "../../arrangement.ts"
import { formatGain } from "../../editing/automation.ts"
import { crossfadesOf } from "../../editing/crossfades.ts"
import { trackColor } from "../../track-colors.ts"
import { clipPeaks, deckLevel } from "../../waveform.ts"
import { CLIP_MARGIN } from "../capturing.ts"
import type { TrackRow } from "../layout.ts"
import { within, xOf, yOf, type Scene } from "./scene.ts"

const LABEL = 16
/** Pixels of a clip's width below which it is drawn without its name */
const NAMED = 44
const HANDLE = 4

interface Box {
	/** The clip's own edges, which may be out of view */
	left: number
	right: number
	/** What is in view of it */
	from: number
	to: number
	y: number
	height: number
}

/** A track's clips, with their waveforms, fades and crossfades */
export function drawClips(scene: Scene, row: TrackRow): void {
	const { paint, arrangement, palette } = scene
	const track = arrangement.tracks[row.track]
	const y = yOf(scene, row.y) + CLIP_MARGIN,
		height = row.height - CLIP_MARGIN * 2 - 1
	const color = trackColor(row.track),
		heard = sounding(track, arrangement) ? 1 : 0.35
	for (const clip of track.clips) {
		const left = xOf(scene, clip.start),
			right = xOf(scene, clip.start + clip.duration)
		const from = Math.max(scene.head, left),
			to = Math.min(scene.width, right)
		if (to <= from) {
			continue
		}
		const box = { left, right, from, to, y, height }
		paint.globalAlpha = heard
		within(scene, [from, y, Math.max(1, to - from - 1), height], () => {
			drawBody(scene, box, color)
			if (scene.has(clip.media)) {
				drawWave(scene, row, clip, box, color)
			} else {
				drawMissing(scene, box, color)
			}
			drawFades(scene, clip, box)
			drawLabel(scene, clip, box, color)
		})
		paint.globalAlpha = 1
		drawFrame(scene, clip, box, color)
	}
	for (const { start, end } of crossfadesOf(track.clips)) {
		const from = Math.max(scene.head, xOf(scene, start)),
			to = Math.min(scene.width, xOf(scene, end))
		if (to > from) {
			paint.globalAlpha = 0.16
			paint.fillStyle = palette.accent
			paint.fillRect(from, y, to - from, height)
			paint.globalAlpha = 1
		}
	}
}

/** See-through, so that both sides of a crossfade show */
function drawBody({ paint }: Scene, { from, to, y, height }: Box, color: string): void {
	const alpha = paint.globalAlpha
	paint.globalAlpha = alpha * 0.28
	paint.fillStyle = color
	paint.fillRect(from, y, to - from, height)
	paint.globalAlpha = alpha
}

function drawWave(
	{ paint, peaks, arrangement, range }: Scene,
	row: TrackRow,
	clip: ArrangementClip,
	{ left, from, to, y, height }: Box,
	color: string
): void {
	const wave = peaks.get(clip.media)
	if (!wave) {
		return
	}
	const track = arrangement.tracks[row.track],
		peakOf = clipPeaks(clip, arrangement, wave)
	const labelled = height > LABEL * 2 ? LABEL : 0
	const middle = y + labelled + (height - labelled) / 2,
		tall = (height - labelled) / 2 - 1
	const at = (x: number) => Math.min(clip.duration, Math.max(0, (x - left) / range.zoom))
	const sizes: number[] = []
	for (let x = from; x <= to; x++) {
		const level = deckLevel(track, arrangement, clip.start + at(x))
		sizes.push(Math.max(0.5, Math.min(1, peakOf(at(x), at(x + 1)) * level) * tall))
	}
	// One outline, along the top and back along the bottom
	paint.beginPath()
	for (const [i, size] of sizes.entries()) {
		paint.lineTo(from + i, middle - size)
	}
	for (let i = sizes.length - 1; i >= 0; i--) {
		paint.lineTo(from + i, middle + sizes[i])
	}
	paint.closePath()
	paint.fillStyle = color
	paint.fill()
}

/** Stripes stand for audio that is not there */
function drawMissing({ paint }: Scene, { left, from, to, y, height }: Box, color: string): void {
	paint.beginPath()
	for (let x = from - height - ((from - left) % 10); x < to; x += 10) {
		paint.moveTo(x, y + height)
		paint.lineTo(x + height, y)
	}
	paint.strokeStyle = color
	paint.stroke()
}

/** Shade what each fade takes away, along its curve */
function drawFades(
	{ paint, range, palette }: Scene,
	clip: ArrangementClip,
	{ left, right, y, height }: Box
): void {
	const draw = (seconds: number, kind: number, edge: number, direction: 1 | -1) => {
		const width = seconds * range.zoom
		if (width < 2) {
			return
		}
		const steps = Math.min(48, Math.ceil(width / 2))
		const curve = new Path2D()
		for (let i = 0; i <= steps; i++) {
			const x = i / steps
			// A fade in rises from its edge, and a fade out falls to it
			const level = direction > 0 ? curveAt(kind, x) : 1 - curveAt(kind, 1 - x)
			curve.lineTo(edge + direction * x * width, y + (1 - level) * height)
		}
		const shade = new Path2D(curve)
		shade.lineTo(edge, y)
		shade.closePath()
		const alpha = paint.globalAlpha
		paint.globalAlpha = alpha * 0.55
		paint.fillStyle = palette.surface
		paint.fill(shade)
		paint.globalAlpha = alpha
		paint.strokeStyle = palette.ink
		paint.lineWidth = 1.5
		paint.stroke(curve)
		paint.lineWidth = 1
	}
	draw(clip.fadeIn, clip.curveIn || 1, left, 1)
	draw(clip.fadeOut, clip.curveOut || 1, right, -1)
}

function drawLabel(
	{ paint, arrangement, palette }: Scene,
	clip: ArrangementClip,
	{ from, to, y }: Box,
	color: string
): void {
	if (to - from < NAMED) {
		return
	}
	const alpha = paint.globalAlpha
	paint.globalAlpha = alpha * 0.4
	paint.fillStyle = color
	paint.fillRect(from, y, to - from, LABEL)
	paint.globalAlpha = alpha
	const { pitch, gain, reversed } = clip
	const words = [
		reversed ? "◀" : "",
		arrangement.media[clip.media].name,
		pitch ? `${pitch > 0 ? "+" : "−"}${Number(Math.abs(pitch).toFixed(2))} st` : "",
		Math.abs(Math.abs(gain) - 1) > 0.005 ? formatGain(gain) : ""
	]
	paint.fillStyle = palette.ink
	paint.fillText(words.filter(Boolean).join("  "), from + 6, y + 12)
}

/** The outline of a selected clip, and the handles of one that is selected or pointed at */
function drawFrame(
	{ paint, selection, target, palette, range }: Scene,
	clip: ArrangementClip,
	{ left, right, from, to, y, height }: Box,
	color: string
): void {
	const selected = selection.clips.has(clip)
	paint.strokeStyle = selected ? palette.ink : color
	paint.lineWidth = selected ? 2 : 1
	const inset = paint.lineWidth / 2
	paint.strokeRect(
		from + inset,
		y + inset,
		Math.max(0, to - from - 1 - inset * 2),
		height - inset * 2
	)
	paint.lineWidth = 1
	const pointed = target?.type === "clip" && target.clip === clip
	if ((!selected && !pointed) || right - left < NAMED) {
		return
	}
	const handles = [
		Math.max(left + HANDLE, left + clip.fadeIn * range.zoom),
		Math.min(right - HANDLE - 1, right - clip.fadeOut * range.zoom)
	]
	for (const x of handles) {
		if (x >= from && x <= to) {
			paint.beginPath()
			paint.arc(x, y + HANDLE + 1, HANDLE, 0, Math.PI * 2)
			paint.fillStyle = palette.ink
			paint.fill()
			paint.strokeStyle = palette.surface
			paint.stroke()
		}
	}
}
