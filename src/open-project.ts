import { listBlobArchive } from "./archive.ts"

const MAX_PROJECT_BYTES = 64 * 1024 * 1024

export interface Candidate {
	name: string
	webkitRelativePath?: string
	read(): Promise<File>
}
/** A project from a file, or from inside a ZIP, and all the audio it might play */
export async function openProject(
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
