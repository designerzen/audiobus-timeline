/** Tells arrangement files apart and loads them. Each format's reader is fetched the first time a
 * file needs it, so depending on this module brings in none of them.
 */
import type { AudioArrangement } from "./arrangement.ts"
import type { ArrangementAudio } from "./audio.ts"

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
		const { listBlobArchive } = await import("./archive.ts")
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

/** Load an ACID 3 to 7 project as audio clips on a timeline.
 *
 * An .acd holds only the arrangement, so pass the audio files it uses, or everything in its folder:
 * they are matched by name. An .acd-zip brings its own, which win over equal matches passed in.
 */
export async function importAcidFile(
	file: File,
	audio: File[] = []
): Promise<ImportedArrangement<File>> {
	return (await import("./acid/import.ts")).importAcidFile(file, audio)
}

/** REAPER sources that are not files of audio */
export const NOT_AUDIO = "MIDI|MIDIPOOL|RPP_PROJECT|CLICK|LTC|EMPTY|SECTION|VIDEOEFFECT"
const AUDIO_SOURCE = new RegExp(`^\\s*<SOURCE (?!(?:${NOT_AUDIO})\\b)\\w`, "m")

/** Whether a REAPER project has audio items, MIDI items or both */
export async function inspectReaperFile(file: Blob): Promise<{ audio: boolean; midi: boolean }> {
	const text = await file.text()
	return { audio: AUDIO_SOURCE.test(text), midi: /^\s*<SOURCE MIDI\b/m.test(text) }
}

/** Load the audio items of a REAPER project. As with an .acd, the audio is in files of its own:
 * pass them, or a ZIP that holds them with the project. MIDI, effects and sends are left out.
 */
export async function importReaperArrangement(
	file: File,
	audio: File[] = []
): Promise<ImportedArrangement<File>> {
	return (await import("./reaper/import.ts")).importReaperArrangement(file, audio)
}

/** Load a mix saved by awesomething's DJ booth or timeline, or by this package */
export async function importMixFile(file: File, audio: File[] = []): Promise<ImportedArrangement> {
	return (await import("./mix-file.ts")).importMixFile(file, audio)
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
