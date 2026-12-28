import { audible, type ArrangementTrack, type AudioArrangement } from "./arrangement.ts"
import { createBlobArchive } from "./archive.ts"
import type { ArrangementAudio, DecodeAudio } from "./audio.ts"
import { createDawProject, createDawProjectMetadata } from "./dawproject.ts"
import { createCueSheet, createEventList, createTracklist } from "./lists.ts"
import { createMixFile } from "./mix-file.ts"
import { createReaperFromArrangement } from "./reaper/write.ts"
import { renderArrangement } from "./render.ts"
import { TRACK_COLORS } from "./view.ts"
import { encodeFloatWav, encodeWav } from "./wav.ts"

export const ARRANGEMENT_EXPORTS = [
	{ id: "wav", name: "Finished mix (WAV)" },
	{ id: "stems", name: "Stems (WAV files)" },
	{ id: "rpp", name: "REAPER project" },
	{ id: "rpp-zip", name: "REAPER project with its audio (ZIP)" },
	{ id: "dawproject", name: "DAWproject (Bitwig, Studio One, Cubase)" },
	{ id: "cue", name: "Cue sheet with WAV" },
	{ id: "txt", name: "Tracklist" },
	{ id: "csv", name: "Every event (CSV)" },
	{ id: "awmix", name: "Mix file, to load here again" }
] as const
export type ArrangementExport = (typeof ARRANGEMENT_EXPORTS)[number]["id"]

export interface ExportOptions {
	decode?: DecodeAudio
	/** Hears how far it has got, in words */
	say?(progress: string): void
}
export interface ExportedArrangement {
	file: File
	/** What the listener should know about it */
	notes: string[]
}

type Audio = readonly (ArrangementAudio | undefined)[]

const safe = (name: string) =>
	name
		// oxlint-disable-next-line no-control-regex -- not allowed in file names
		.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
		.replace(/^\.+|[. ]+$/g, "") || "Mix"
const missing = ({ length }: { length: number }) =>
	length ? [`without ${length} file${length === 1 ? "" : "s"} that could not be played`] : []

async function mixDown(
	arrangement: AudioArrangement,
	audio: Audio,
	{ decode, say }: ExportOptions
): Promise<ExportedArrangement> {
	const { buffer, problems } = await renderArrangement(arrangement, audio, {
		decode,
		onProgress: (done) => say?.(`Mixing down ${Math.round(done * 100)}%`)
	})
	const channels = [buffer.getChannelData(0), buffer.getChannelData(1)]
	let peak = 0
	for (const data of channels) {
		for (const value of data) {
			peak = Math.max(peak, Math.abs(value))
		}
	}
	const notes = missing(problems)
	if (peak > 1) {
		for (const data of channels) {
			for (let i = 0; i < data.length; i++) {
				data[i] /= peak
			}
		}
		notes.unshift(`turned down ${(20 * Math.log10(peak)).toFixed(1)} dB so it does not clip`)
	}
	const data = encodeWav(channels[0], channels[1], buffer.sampleRate)
	return {
		file: new File([data], `${safe(arrangement.title)}.wav`, { type: "audio/wav" }),
		notes
	}
}

/** Render each track on its own, moves and effects included, with the silence around it trimmed.
 * Resolves to an arrangement that plays those files as they are.
 */
async function bounce(arrangement: AudioArrangement, audio: Audio, options: ExportOptions) {
	const heard = arrangement.tracks.filter(
		(track) => !track.recording && track.clips.length && audible(track, arrangement.tracks)
	)
	const problems = new Set<number>()
	const files: { name: string; data: ArrayBuffer }[] = []
	const media: AudioArrangement["media"] = [],
		tracks: ArrangementTrack[] = []
	let sampleRate = 44100
	const add = async (track: ArrangementTrack, mute: boolean) => {
		// Without the booth's limiter, which works on the whole mix
		const { buffer, problems: lost } = await renderArrangement(
			{
				...arrangement,
				booth: null,
				heard: track.recording ? "recording" : "stems",
				tracks: [{ ...track, solo: false }]
			},
			audio,
			{ decode: options.decode, tail: 3 }
		)
		for (const index of lost) {
			problems.add(index)
		}
		sampleRate = buffer.sampleRate
		const left = buffer.getChannelData(0),
			right = buffer.getChannelData(1)
		const silent = (i: number) => Math.abs(left[i]) < 1e-5 && Math.abs(right[i]) < 1e-5
		let from = 0,
			to = left.length
		while (from < to && silent(from)) {
			from++
		}
		while (to > from && silent(to - 1)) {
			to--
		}
		if (from === to) {
			return
		}
		const name = [track.recording ? "" : track.group, track.name].filter(Boolean).join(" ")
		const file = `${String(media.length + 1).padStart(2, "0")} ${safe(name)}.wav`
		const path = `audio/${file}`,
			duration = (to - from) / sampleRate
		files.push({
			name: path,
			data: encodeFloatWav(left.subarray(from, to), right.subarray(from, to), sampleRate)
		})
		tracks.push({
			id: media.length + 1,
			name,
			group: track.group,
			volume: 1,
			pan: 0,
			mute,
			solo: false,
			volumeEnvelope: null,
			panEnvelope: null,
			clips: [
				{
					media: media.length,
					start: from / sampleRate,
					duration,
					offset: 0,
					reversed: false,
					pitch: 0,
					gain: 1,
					fadeIn: 0,
					fadeOut: 0,
					curveIn: 1,
					curveOut: 1
				}
			]
		})
		media.push({
			path,
			name: file,
			duration,
			type: "oneshot",
			beats: 0,
			tempo: 0,
			root: null
		})
	}
	for (const [index, track] of heard.entries()) {
		options.say?.(`Rendering track ${index + 1} of ${heard.length}`)
		await add(track, false)
	}
	const recording = arrangement.tracks.find((track) => track.recording)
	if (recording) {
		options.say?.("Adding the exact recording")
		await add(recording, heard.length > 0)
	}
	if (!tracks.length) {
		throw new Error("There is nothing to hear in it")
	}
	const bpm = arrangement.booth
		? arrangement.sections.find((section) => section.bpm)?.bpm || 120
		: undefined
	const made: AudioArrangement = {
		...arrangement,
		booth: null,
		media,
		tracks,
		tempos: bpm ? [{ tick: 0, time: 0, bpm }] : arrangement.tempos
	}
	return { arrangement: made, files, problems: [...problems], sampleRate }
}

/** A REAPER project beside copies of the audio it plays, each once */
async function packReaper(arrangement: AudioArrangement, audio: Audio): Promise<Blob> {
	const paths = new Map<ArrangementAudio, string>()
	const files: { name: string; data: Blob }[] = []
	const media = arrangement.media.map((one, index) => {
		const held = audio[index]
		if (!(held instanceof Blob)) {
			return one
		}
		let path = paths.get(held)
		if (!path) {
			const name = held instanceof File && held.name ? held.name : one.name
			path = `audio/${String(paths.size + 1).padStart(2, "0")} ${safe(name)}`
			paths.set(held, path)
			files.push({ name: path, data: held })
		}
		return { ...one, path, name: path.slice(6) }
	})
	const project = createReaperFromArrangement({ ...arrangement, media })
	return createBlobArchive([{ name: `${safe(arrangement.title)}.rpp`, data: project }, ...files])
}

/** Write an arrangement as another file, rendering its audio where the format needs that */
export async function exportArrangement(
	format: ArrangementExport,
	arrangement: AudioArrangement,
	audio: Audio,
	options: ExportOptions = {}
): Promise<ExportedArrangement> {
	const { say } = options
	const name = safe(arrangement.title)
	const done = (
		data: BlobPart,
		extension: string,
		notes: string[] = [],
		type = "application/zip"
	): ExportedArrangement => ({ file: new File([data], `${name}.${extension}`, { type }), notes })
	switch (format) {
		case "wav":
			return mixDown(arrangement, audio, options)
		case "txt":
			return done(createTracklist(arrangement), "txt", [], "text/plain")
		case "csv":
			return done(createEventList(arrangement), "csv", [], "text/csv")
		case "awmix":
			say?.("Packing the mix")
			return done(await createMixFile(arrangement, audio), "awmix")
		case "cue": {
			const { file, notes } = await mixDown(arrangement, audio, options)
			const cue = `﻿${createCueSheet(arrangement, file.name)}`
			const files = [
				{ name: `${name}.cue`, data: cue },
				{ name: file.name, data: file }
			]
			return done(await createBlobArchive(files), "zip", notes)
		}
	}
	// Clips that keep to a tempo can stay clips, playing the files they always did
	if (format === "rpp" && !arrangement.booth) {
		const files = audio.map((held) => (held instanceof File ? held : undefined))
		const project = createReaperFromArrangement(arrangement, files)
		return done(project, "rpp", ["REAPER asks for any audio it cannot find"], "text/plain")
	}
	const whole = audio.every((held) => !held || held instanceof Blob)
	if (format === "rpp-zip" && !arrangement.booth && whole) {
		say?.("Packing")
		const lost = arrangement.media.filter((_, index) => !audio[index])
		return done(await packReaper(arrangement, audio), "reaper.zip", missing(lost))
	}
	const made = await bounce(arrangement, audio, options)
	const notes = missing(made.problems)
	say?.("Packing")
	if (format === "stems") {
		const files = made.files.map((file) => ({ ...file, name: file.name.slice(6) }))
		return done(await createBlobArchive(files), "stems.zip", notes)
	}
	if (format === "rpp" || format === "rpp-zip") {
		const project = { name: `${name}.rpp`, data: createReaperFromArrangement(made.arrangement) }
		return done(await createBlobArchive([project, ...made.files]), "reaper.zip", notes)
	}
	const { sampleRate } = made
	const project = createDawProject(made.arrangement, { sampleRate, colors: TRACK_COLORS })
	return done(
		await createBlobArchive([
			{ name: "project.xml", data: project },
			{ name: "metadata.xml", data: createDawProjectMetadata(arrangement) },
			...made.files
		]),
		"dawproject",
		notes
	)
}
