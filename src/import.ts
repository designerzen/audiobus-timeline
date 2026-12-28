import { matchMedia, type AudioArrangement } from "./arrangement.ts"
import { parseAcidProject } from "./acid/acid-project.ts"
import { listBlobArchive } from "./archive.ts"
import { audioLength } from "./audio-length.ts"
import type { ArrangementAudio } from "./audio.ts"
import { readMixFile } from "./mix-file.ts"
import { hasReaperAudio, hasReaperMidi, parseReaperArrangement } from "./reaper/read.ts"

const MAX_PROJECT_BYTES = 64 * 1024 * 1024

export const isAcidFile = (file: Pick<File, "name">) => /\.acd(-zip|-bak)?$/i.test(file.name)
export const isMixFile = (file: Pick<File, "name">) => /\.awmix$/i.test(file.name)
export const isReaperFile = (file: Pick<File, "name">) => /\.rpp(-bak)?$/i.test(file.name)
/** Whether a file's name says it is an arrangement this package reads */
export const isArrangementFile = (file: Pick<File, "name">) =>
	isAcidFile(file) || isReaperFile(file) || isMixFile(file)

export interface ImportedArrangement<T = ArrangementAudio> {
	arrangement: AudioArrangement
	/** The file for each of the arrangement's media, or undefined where it was not found */
	files: (T | undefined)[]
}

/** What a file holds, by its contents, for files whose name does not say */
export async function detectArrangementFile(
	file: Blob
): Promise<"acid" | "reaper" | "mix" | undefined> {
	const head = new Uint8Array(await file.slice(0, 64).arrayBuffer())
	if (/^\s*<REAPER_PROJECT\b/.test(new TextDecoder().decode(head))) {
		return "reaper"
	}
	const id = [...head.subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
	// The Wave64 container's own ID. Audio in that container is told apart by its form.
	if (id === "726966662e91cf11a5d628db04c10000") {
		const form = new Uint8Array(await file.slice(24, 28).arrayBuffer())
		return [0x6d, 0x07, 0x1c, 0xea].every((byte, index) => form[index] === byte)
			? "acid"
			: undefined
	}
	if (id.startsWith("504b0304")) {
		const names = (await listBlobArchive(file).catch(() => [])).map(({ name }) => name)
		if (names.includes("mix.json")) {
			return "mix"
		}
		if (names.some((name) => /\.acd$/i.test(name))) {
			return "acid"
		}
		if (names.some((name) => /\.rpp$/i.test(name))) {
			return "reaper"
		}
	}
	return undefined
}

interface Candidate {
	name: string
	webkitRelativePath?: string
	read(): Promise<File>
}
/** A project from a file, or from inside a ZIP, and all the audio it might play */
async function openProject(
	file: File,
	audio: File[],
	extension: RegExp,
	kind: string
): Promise<{ project: File; candidates: Candidate[] }> {
	const zipped = (await file.slice(0, 2).text()) === "PK"
	const entries = zipped ? await listBlobArchive(file) : []
	const inside = entries.find((entry) => extension.test(entry.name))
	if (zipped && !inside) {
		throw new Error(`This ZIP file holds no ${kind} project`)
	}
	const project = inside ? await inside.read() : file
	if (!project.size || project.size > MAX_PROJECT_BYTES) {
		throw new Error(`Choose a nonempty ${kind} project up to 64 MB`)
	}
	const supplied = audio.map((held) => ({
		name: held.name,
		webkitRelativePath: held.webkitRelativePath,
		read: async () => held
	}))
	return { project, candidates: [...entries, ...supplied] }
}

/** Load an ACID 3 to 7 project as audio clips on a timeline.
 *
 * An .acd holds only the arrangement, so pass the audio files it uses, or everything in its folder:
 * they are matched by name. An .acd-zip brings its own, which win over equal matches passed in.
 */
export async function importAcidFile(
	file: File,
	audio: File[] = []
): Promise<ImportedArrangement<File>> {
	const { project, candidates } = await openProject(file, audio, /\.acd$/i, "ACID")
	const arrangement = parseAcidProject(new Uint8Array(await project.arrayBuffer()), project.name)
	const files: (File | undefined)[] = []
	// One at a time, as a project's audio can be large
	for (const match of matchMedia(arrangement.media, candidates)) {
		files.push(await match?.read())
	}
	return { arrangement, files }
}

/** Whether a REAPER project has audio items, MIDI items or both */
export async function inspectReaperFile(file: Blob): Promise<{ audio: boolean; midi: boolean }> {
	const text = await file.text()
	return { audio: hasReaperAudio(text), midi: hasReaperMidi(text) }
}

/** Load the audio items of a REAPER project. As with an .acd, the audio is in files of its own:
 * pass them, or a ZIP that holds them with the project. MIDI, effects and sends are left out.
 */
export async function importReaperArrangement(
	file: File,
	audio: File[] = []
): Promise<ImportedArrangement<File>> {
	const { project, candidates } = await openProject(file, audio, /\.rpp$/i, "REAPER")
	const text = await project.text()
	// Read once to learn which files it plays, then again knowing how long they are
	const { media } = parseReaperArrangement(text, project.name)
	const found = new Map<string, File | undefined>()
	const lengths = new Map<string, number | undefined>()
	const matches = matchMedia(media, candidates)
	for (const [index, { path }] of media.entries()) {
		if (!found.has(path)) {
			const held = await matches[index]?.read()
			found.set(path, held)
			lengths.set(path, held && (await audioLength(held)))
		}
	}
	const arrangement = parseReaperArrangement(text, project.name, {
		lengthOf: (path) => lengths.get(path)
	})
	return { arrangement, files: arrangement.media.map(({ path }) => found.get(path)) }
}

/** Load a mix saved by awesomething's DJ booth or timeline, or by this package */
export async function importMixFile(file: File, audio: File[] = []): Promise<ImportedArrangement> {
	const { arrangement, audio: files } = await readMixFile(await listBlobArchive(file))
	const supplied = matchMedia(arrangement.media, audio)
	return { arrangement, files: files.map((held, index) => held ?? supplied[index]) }
}

/** An audio file on its own, such as a recording of a mix, as an arrangement of one clip */
export function arrangementFromAudio(file: File, duration: number): ImportedArrangement<File> {
	const title = file.name.replace(/\.\w+$/, "")
	return {
		files: [file],
		arrangement: {
			plain: true,
			title,
			artist: "",
			ppq: 960,
			bpm: 120,
			key: null,
			warnings: [],
			sections: [],
			duration,
			meter: { numerator: 4, denominator: 4 },
			tempos: [{ tick: 0, time: 0, bpm: 120 }],
			media: [
				{
					path: file.name,
					name: file.name,
					duration,
					type: "oneshot",
					beats: 0,
					tempo: 0,
					root: null
				}
			],
			tracks: [
				{
					id: 1,
					name: title,
					group: "",
					volume: 1,
					pan: 0,
					mute: false,
					solo: false,
					volumeEnvelope: null,
					panEnvelope: null,
					clips: [
						{
							media: 0,
							start: 0,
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
				}
			]
		}
	}
}

/** Load any arrangement file, by its name or else its contents */
export async function importArrangement(
	file: File,
	audio: File[] = []
): Promise<ImportedArrangement> {
	const kind = isMixFile(file)
		? "mix"
		: isAcidFile(file)
			? "acid"
			: isReaperFile(file)
				? "reaper"
				: await detectArrangementFile(file)
	switch (kind) {
		case "mix":
			return importMixFile(file, audio)
		case "acid":
			return importAcidFile(file, audio)
		case "reaper":
			return importReaperArrangement(file, audio)
		default:
			throw new Error(`${file.name} is not an ACID or REAPER project, or a mix file`)
	}
}
