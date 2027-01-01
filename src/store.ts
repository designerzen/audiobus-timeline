/** Projects and their audio, kept in the browser. They are far too large for the settings a host
 * saves, which hold only a project's ID.
 */
import type { AudioArrangement } from "./arrangement.ts"
import type { ArrangementAudio } from "./audio.ts"
import { isArrangement } from "./check.ts"

const DATABASE = "audiobus-timeline"
const PROJECTS = "projects"
const AUDIO = "audio"

interface StoredProject {
	arrangement: AudioArrangement
	/** As its file had it, if it was edited since */
	source?: AudioArrangement
	/** Keys of its audio, in the order of its media */
	audio: (string | null)[]
}

let database: Promise<IDBDatabase> | undefined
function open(): Promise<IDBDatabase> {
	database ??= new Promise((resolve, reject) => {
		const request = indexedDB.open(DATABASE, 1)
		request.onupgradeneeded = () => {
			request.result.createObjectStore(PROJECTS)
			request.result.createObjectStore(AUDIO)
		}
		request.onerror = () => {
			database = undefined
			reject(new Error("This browser will not keep files"))
		}
		request.onsuccess = () => {
			request.result.onversionchange = () => {
				request.result.close()
				database = undefined
			}
			resolve(request.result)
		}
	})
	return database
}
async function run<T>(
	store: string,
	mode: IDBTransactionMode,
	action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await open()
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(store, mode)
		const request = action(transaction.objectStore(store))
		transaction.oncomplete = () => resolve(request.result)
		transaction.onabort = () =>
			reject(transaction.error ?? new Error("This browser has no room for these files"))
	})
}

async function hashOf(bytes: BufferSource): Promise<string> {
	const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
	return [...hash.subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}
const hashText = (text: string) => hashOf(new TextEncoder().encode(text))
/** Audio whose key is known, as working it out means reading the whole file */
const keysOf = new WeakMap<ArrangementAudio, string>()
async function keyOf(audio: ArrangementAudio): Promise<string> {
	const key = keysOf.get(audio) ?? (await makeKey(audio))
	keysOf.set(audio, key)
	return key
}
async function makeKey(audio: ArrangementAudio): Promise<string> {
	if (audio instanceof Blob) {
		return hashOf(await audio.arrayBuffer())
	}
	const keys: string[] = []
	for (const segment of audio.segments) {
		keys.push(await hashOf(await segment.arrayBuffer()))
	}
	return hashText([audio.seconds, audio.duration, ...keys].join(" "))
}

/** The same project always has the same ID, whatever its levels are set to */
export function projectId(arrangement: AudioArrangement): Promise<string> {
	const tracks = arrangement.tracks.map(
		({ volume: _v, pan: _p, mute: _m, solo: _s, ...track }) => track
	)
	const media = arrangement.media.map(({ path }) => path)
	return hashText(JSON.stringify({ ...arrangement, heard: undefined, media, tracks }))
}

/** Keep a project, and any of its audio that is not kept already */
export async function saveProject(
	id: string,
	arrangement: AudioArrangement,
	audio: readonly (ArrangementAudio | undefined)[],
	source?: AudioArrangement
): Promise<void> {
	const keys: (string | null)[] = []
	for (const held of audio) {
		if (!held) {
			keys.push(null)
			continue
		}
		const key = await keyOf(held)
		if (!(await run(AUDIO, "readonly", (store) => store.count(key)))) {
			await run(AUDIO, "readwrite", (store) => store.put(held, key))
		}
		keys.push(key)
	}
	const project: StoredProject = { arrangement, audio: keys, ...(source && { source }) }
	await run(PROJECTS, "readwrite", (store) => store.put(project, id))
}

export async function readProject(id: string): Promise<
	| {
			arrangement: AudioArrangement
			/** Only if it was edited */
			source?: AudioArrangement
			audio: (ArrangementAudio | undefined)[]
	  }
	| undefined
> {
	const project = await run<StoredProject | undefined>(PROJECTS, "readonly", (store) =>
		store.get(id)
	)
	if (!project || !isArrangement(project.arrangement)) {
		return undefined
	}
	const audio = await Promise.all(
		project.arrangement.media.map(async (_, index) => {
			const key = project.audio[index]
			if (!key) {
				return undefined
			}
			const held = await run<ArrangementAudio | undefined>(AUDIO, "readonly", (store) =>
				store.get(key)
			)
			if (held) {
				keysOf.set(held, key)
			}
			return held
		})
	)
	const source = isArrangement(project.source) ? project.source : undefined
	return { arrangement: project.arrangement, source, audio }
}

/** Remove a project, and the audio that no other project here plays */
export async function deleteProject(id: string): Promise<void> {
	const project = await run<StoredProject | undefined>(PROJECTS, "readonly", (store) =>
		store.get(id)
	)
	await run(PROJECTS, "readwrite", (store) => store.delete(id))
	const others = await run<StoredProject[]>(PROJECTS, "readonly", (store) => store.getAll())
	const used = new Set(others.flatMap(({ audio }) => audio))
	for (const key of new Set(project?.audio)) {
		if (key && !used.has(key)) {
			await run(AUDIO, "readwrite", (store) => store.delete(key))
		}
	}
}
