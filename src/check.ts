import type { ArrangementPoint, AudioArrangement } from "./arrangement.ts"

const finite = (...values: unknown[]) => values.every((value) => Number.isFinite(value))
const text = (...values: unknown[]) => values.every((value) => typeof value === "string")
const points = (value: unknown): boolean =>
	value === null ||
	value === undefined ||
	(Array.isArray(value) &&
		value.every((point: ArrangementPoint) => finite(point?.time, point?.value)))

/** Whether data from a file or a store is an arrangement that is safe to draw and play */
export function isArrangement(value: unknown): value is AudioArrangement {
	const it = value as AudioArrangement
	if (
		!it ||
		!text(it.title) ||
		!finite(it.ppq, it.duration, it.meter?.numerator, it.meter?.denominator) ||
		!(it.ppq > 0 && it.duration >= 0 && it.meter.numerator > 0 && it.meter.denominator > 0) ||
		![it.tempos, it.sections, it.media, it.tracks, it.warnings].every(Array.isArray)
	) {
		return false
	}
	return (
		it.tempos.length > 0 &&
		it.tempos.every((tempo) => finite(tempo?.tick, tempo?.time, tempo?.bpm) && tempo.bpm > 0) &&
		it.sections.every((one) => text(one?.name) && finite(one.start, one.end ?? 0)) &&
		it.media.every((one) => text(one?.name, one?.path) && finite(one.duration ?? 0)) &&
		it.tracks.every(
			(track) =>
				text(track?.name) &&
				finite(track.volume, track.pan) &&
				Array.isArray(track.clips) &&
				[
					track.volumeEnvelope,
					track.panEnvelope,
					track.stemEnvelope,
					...Object.values(track.eq ?? {}),
					...Object.values(track.effects ?? {})
				].every(points) &&
				track.clips.every(
					(clip) =>
						it.media[clip?.media] !== undefined &&
						finite(clip.start, clip.duration, clip.offset, clip.gain, clip.pitch) &&
						finite(clip.fadeIn, clip.fadeOut) &&
						clip.duration > 0 &&
						(!clip.map ||
							(clip.map.length > 1 && clip.map.every((point) => finite(...point)))) &&
						(!clip.scratch || (!!clip.map && clip.levels?.length === clip.map.length))
				)
		)
	)
}
