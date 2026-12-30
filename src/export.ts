/** The files an arrangement can be written as. What writes them is fetched when one is asked for. */
import type { AudioArrangement } from "./arrangement.ts"
import type { ArrangementAudio, DecodeAudio } from "./audio.ts"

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

/** Write an arrangement as another file, rendering its audio where the format needs that */
export async function exportArrangement(
	format: ArrangementExport,
	arrangement: AudioArrangement,
	audio: readonly (ArrangementAudio | undefined)[],
	options: ExportOptions = {}
): Promise<ExportedArrangement> {
	const { writeArrangement } = await import("./export-files.ts")
	return writeArrangement(format, arrangement, audio, options)
}
