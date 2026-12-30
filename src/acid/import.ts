import { matchMedia } from "../arrangement.ts"
import type { ImportedArrangement } from "../import.ts"
import { openProject } from "../open-project.ts"
import { parseAcidProject } from "./acid-project.ts"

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
