import {
	along,
	clipLevel,
	clipTimeMap,
	envelopeAt,
	sounding,
	tempoMap,
	type ArrangementClip,
	type ArrangementMedia,
	type ArrangementTrack,
	type AudioArrangement
} from "./arrangement.ts"
import { clockTime } from "./clock-time.ts"
import { PEAK_RATE, type Peaks } from "./sounds.ts"

export const TRACK_COLORS = ["#e65931", "#cc8915", "#32a280", "#528aca", "#9168ca", "#d1658c"]

type TimeMap = [number, number][]
interface Mapped {
	arrangement: AudioArrangement
	duration: number
	map: TimeMap
}
/** Each clip's time map, until its file's length is learned */
const maps = new WeakMap<ArrangementClip, Mapped>()
function mapOf(clip: ArrangementClip, arrangement: AudioArrangement): TimeMap {
	const { duration } = arrangement.media[clip.media]
	let entry = maps.get(clip)
	if (!entry || entry.duration !== duration || entry.arrangement !== arrangement) {
		entry = { arrangement, duration, map: clipTimeMap(clip, arrangement) }
		maps.set(clip, entry)
	}
	return entry.map
}

/** A clip's loudest moment, 0 to 1, between two times into it */
function peakOf(
	clip: ArrangementClip,
	media: ArrangementMedia,
	wave: Peaks,
	map: TimeMap,
	from: number,
	to: number
): number {
	const a = clip.offset + along(map, from),
		b = clip.offset + along(map, to)
	const steps = Math.min(48, Math.max(1, Math.ceil(Math.abs(b - a) * PEAK_RATE)))
	let peak = 0
	for (let step = 0; step < steps; step++) {
		let time = a + ((b - a) * step) / steps
		if (media.type === "loop") {
			time = ((time % wave.duration) + wave.duration) % wave.duration
		}
		if (clip.reversed) {
			time = wave.duration - time
		}
		peak = Math.max(peak, wave.data[Math.floor(time * PEAK_RATE)] ?? 0)
	}
	// A clip turned upside down is as loud
	return (peak / 255) * Math.abs(clipLevel(clip, (from + to) / 2))
}

/** A DJ set's faders are drawn too, to show which deck was heard */
const faded = (track: ArrangementTrack, { booth }: AudioArrangement, time: number) =>
	booth ? envelopeAt(track.volumeEnvelope, time, 1) * envelopeAt(track.stemEnvelope, time, 1) : 1

/** Loudness of everything that sounds, in equal slices of the arrangement */
export function overviewPeaks(
	arrangement: AudioArrangement,
	peaks: ReadonlyMap<number, Peaks>,
	slices: number
): number[] {
	const { duration, tracks, media } = arrangement
	const slice = duration / slices,
		out = new Array<number>(slices).fill(0)
	for (const track of tracks) {
		if (!sounding(track, arrangement)) {
			continue
		}
		for (const clip of track.clips) {
			const wave = peaks.get(clip.media)
			if (!wave) {
				continue
			}
			const map = mapOf(clip, arrangement)
			const end = Math.min(slices, (clip.start + clip.duration) / slice)
			for (let i = Math.max(0, Math.floor(clip.start / slice)); i < end; i++) {
				const from = Math.max(0, i * slice - clip.start),
					to = Math.min(clip.duration, (i + 1) * slice - clip.start)
				const level = peakOf(clip, media[clip.media], wave, map, from, to)
				out[i] = Math.max(
					out[i],
					level * track.volume * faded(track, arrangement, i * slice)
				)
			}
		}
	}
	return out
}

const CLOCK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]
const LINE_GAP = 46

/** Lines far enough apart to read: bars placed by the tempo map, or the time for a DJ set, where
 * each deck has a tempo of its own.
 */
export function* rulerLines(
	arrangement: AudioArrangement,
	zoom: number,
	from: number,
	to: number
): Generator<[string, number]> {
	if (arrangement.booth || arrangement.plain) {
		const step = CLOCK_STEPS.find((seconds) => seconds * zoom >= LINE_GAP) ?? 3600
		for (let time = Math.max(0, Math.floor(from / step) * step); time <= to; time += step) {
			yield [clockTime(time), time]
		}
		return
	}
	const { tempos, ppq, meter } = arrangement
	const map = tempoMap(tempos, ppq)
	const bar = (ppq * 4 * meter.numerator) / meter.denominator
	let step = 1
	while (((step * bar * 60) / ppq / map.bpm(from)) * zoom < LINE_GAP) {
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

export interface TimelineView {
	arrangement: AudioArrangement
	peaks: ReadonlyMap<number, Peaks>
	/** Whether a media file is there to play */
	has(media: number): boolean
	/** Pixels a second */
	zoom: number
	/** How far it is scrolled */
	left: number
	top: number
	width: number
	height: number
	/** Width of the track headers, which are not drawn */
	head: number
	/** Heights of the ruler and of each track */
	ruler: number
	row: number
	/** Seconds that repeat */
	loop?: [number, number]
	selected?: number
	colors: { ink: string; line: string; surface: string; accent: string; font: string }
}

export function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
	const ratio = globalThis.devicePixelRatio || 1
	const w = Math.max(1, Math.round(width * ratio)),
		h = Math.max(1, Math.round(height * ratio))
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w
		canvas.height = h
		canvas.style.width = `${width}px`
		canvas.style.height = `${height}px`
	}
	const paint = canvas.getContext("2d")
	paint?.setTransform(ratio, 0, 0, ratio, 0, 0)
	paint?.clearRect(0, 0, width, height)
	return paint
}

/** Draw the visible part of an arrangement */
export function drawTimeline(canvas: HTMLCanvasElement, view: TimelineView): void {
	const { arrangement, zoom, left, top, width, height, head, ruler, row, colors } = view
	const paint = fitCanvas(canvas, width, height)
	if (!paint) {
		return
	}
	const { ink, line, surface, accent } = colors
	const { tracks, sections, duration } = arrangement
	const place = (time: number) => head + time * zoom - left
	const clipped = (x: number, y: number, w: number, h: number, draw: () => void) => {
		paint.save()
		paint.beginPath()
		paint.rect(x, y, Math.max(0, w), h)
		paint.clip()
		draw()
		paint.restore()
	}
	paint.font = colors.font
	const lines = [...rulerLines(arrangement, zoom, left / zoom, (left + width - head) / zoom)]
	paint.fillStyle = line
	for (const [, time] of lines) {
		if (place(time) >= head) {
			paint.fillRect(Math.round(place(time)), ruler, 1, height)
		}
	}

	const drawClip = (track: ArrangementTrack, clip: ArrangementClip, y: number, color: string) => {
		const x0 = place(clip.start),
			x1 = x0 + clip.duration * zoom
		const from = Math.max(head, x0),
			to = Math.min(width, x1)
		if (to <= from) {
			return
		}
		const media = arrangement.media[clip.media],
			tall = row - 7,
			present = view.has(clip.media)
		const alpha = sounding(track, arrangement) ? 1 : 0.35
		paint.fillStyle = paint.strokeStyle = color
		paint.globalAlpha = alpha * (present ? 0.28 : 0.1)
		paint.fillRect(from, y, Math.max(1, to - from - 1), tall)
		paint.globalAlpha = alpha
		if (!present) {
			clipped(from, y, to - from - 1, tall, () => {
				paint.beginPath()
				for (let x = from - tall - ((from - x0) % 10); x < to; x += 10) {
					paint.moveTo(x, y + tall)
					paint.lineTo(x + tall, y)
				}
				paint.stroke()
			})
		}
		const wave = view.peaks.get(clip.media)
		if (present && wave) {
			const map = mapOf(clip, arrangement)
			const at = (x: number) => Math.min(clip.duration, Math.max(0, (x - x0) / zoom))
			for (let x = from; x < to; x++) {
				const peak =
					peakOf(clip, media, wave, map, at(x), at(x + 1)) *
					faded(track, arrangement, clip.start + at(x))
				const size = Math.min(1, peak) * (tall - 4)
				paint.fillRect(x, y + (tall - size) / 2, 1, Math.max(0.5, size))
			}
		}
		if (to - from > 60) {
			clipped(from, y, to - from - 4, 14, () => {
				const pitch = clip.pitch
					? ` ${clip.pitch > 0 ? "+" : ""}${Number(clip.pitch.toFixed(2))}`
					: ""
				paint.fillStyle = ink
				paint.fillText((clip.reversed ? "◀ " : "") + media.name + pitch, from + 4, y + 11)
			})
		}
	}
	for (const [index, track] of tracks.entries()) {
		const y = ruler + index * row - top
		if (y > height || y + row < ruler) {
			continue
		}
		if (index === view.selected) {
			paint.globalAlpha = 0.08
			paint.fillStyle = accent
			paint.fillRect(head, y, width, row - 1)
			paint.globalAlpha = 1
		}
		paint.fillStyle = line
		paint.fillRect(head, y + row - 1, width, 1)
		for (const clip of track.clips) {
			drawClip(track, clip, y + 3, TRACK_COLORS[index % TRACK_COLORS.length])
		}
		paint.globalAlpha = 1
	}

	// The ruler covers the rows scrolled beneath it
	paint.fillStyle = surface
	paint.fillRect(0, 0, width, ruler)
	if (view.loop) {
		const from = Math.max(head, place(view.loop[0])),
			to = Math.min(width, place(view.loop[1]))
		if (to > from) {
			paint.fillStyle = accent
			paint.globalAlpha = 0.35
			paint.fillRect(from, ruler - 5, to - from, 4)
			paint.globalAlpha = 0.06
			paint.fillRect(from, ruler, to - from, height)
			paint.globalAlpha = 1
		}
	}
	paint.fillStyle = line
	paint.fillRect(0, ruler - 1, width, 1)
	for (const [number, time] of lines) {
		const x = Math.round(place(time))
		if (x < head) {
			continue
		}
		paint.fillStyle = line
		paint.fillRect(x, 24, 1, ruler - 24)
		paint.fillStyle = ink
		paint.fillText(number, x + 4, ruler - 7)
	}
	for (const [index, section] of sections.entries()) {
		const x = place(section.start),
			end = place(section.end ?? sections[index + 1]?.start ?? duration)
		if (x > width || end < head) {
			continue
		}
		const from = Math.max(head, x)
		paint.fillStyle = accent
		if (section.end !== null) {
			paint.globalAlpha = 0.18
			paint.fillRect(from, 3, Math.max(0, end - from - 1), 18)
			paint.globalAlpha = 1
		}
		if (x >= head) {
			paint.fillRect(x, 3, 2, 18)
		}
		clipped(from, 0, end - from - 4, 22, () => {
			paint.fillStyle = ink
			paint.fillText(section.name, from + 6, 16)
		})
	}
}

/** Draw the whole arrangement as one waveform, with the playhead, the loop and the part in view */
export function drawOverview(
	canvas: HTMLCanvasElement,
	levels: readonly number[],
	{
		width,
		height,
		played,
		loop,
		shown,
		colors
	}: {
		width: number
		height: number
		/** Fractions of the whole */
		played: number
		loop?: [number, number]
		shown: [number, number]
		colors: TimelineView["colors"]
	}
): void {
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
	span(shown, 0.08, colors.ink)
	if (loop) {
		span(loop, 0.2, colors.accent)
	}
	const bar = width / (levels.length || 1)
	for (const [index, level] of levels.entries()) {
		const size = Math.max(1, Math.min(1, level) * (height - 4))
		paint.fillStyle = index / levels.length < played ? colors.accent : colors.ink
		paint.globalAlpha = 0.75
		paint.fillRect(index * bar, (height - size) / 2, Math.max(0.5, bar), size)
	}
	paint.globalAlpha = 1
	paint.fillStyle = colors.accent
	paint.fillRect(Math.round(played * width) - 1, 0, 2, height)
}
