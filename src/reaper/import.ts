import { matchMedia } from "../arrangement.ts"
import { audioLength } from "../audio-length.ts"
import type { ImportedArrangement } from "../import.ts"
import { openProject } from "../open-project.ts"
import { parseReaperArrangement } from "./read.ts"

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
