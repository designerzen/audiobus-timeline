/** Mix files (.awmix): a mix from awesomething's DJ booth or timeline, with its audio */
import { matchMedia, type AudioArrangement } from "./arrangement.ts"
import { createBlobArchive, listBlobArchive, type BlobArchiveEntry } from "./archive.ts"
import type { ArrangementAudio } from "./audio.ts"
import { isArrangement } from "./check.ts"
import type { ImportedArrangement } from "./import.ts"

interface MixFile {
	version: number
	mix: { id: string; added: number; file: string; session: AudioArrangement; original: unknown[] }
	audio: (
		| { keys: number | string; name: string; type: string; file?: string }
		| { stems: string; segments: string[]; seconds: number; duration: number }
	)[]
}

/** Read a mix file. Audio is undefined where the file does not hold it, as for records that a
 * booth fetches from its own site.
 */
export async function readMixFile(
	entries: BlobArchiveEntry[]
): Promise<{ arrangement: AudioArrangement; audio: (ArrangementAudio | undefined)[] }> {
	const read = async (name: string) => {
		const entry = entries.find((one) => one.name === name)
		if (!entry) {
			throw new Error("This mix file is incomplete")
		}
		return entry.read()
	}
	const { version, mix, audio } = JSON.parse(await (await read("mix.json")).text()) as MixFile
	if (version !== 1 || !isArrangement(mix?.session) || !Array.isArray(audio)) {
		throw new Error("This mix file was made by a newer version, or is damaged")
	}
	const found = new Map<number | string, ArrangementAudio>()
	for (const one of audio) {
		if ("stems" in one) {
			const segments: Blob[] = []
			for (const segment of one.segments) {
				segments.push(await read(segment))
			}
			const { seconds, duration } = one
			found.set(`stems ${one.stems}`, { segments, seconds, duration })
		} else {
			const { keys, name, type, file } = one
			found.set(keys, new File([await read(name)], file || name.split("/").pop()!, { type }))
		}
	}
	const arrangement = mix.session
	const files = arrangement.media.map(({ source }, index) => {
		const own = found.get(index)
		if (own || !source) {
			return own
		}
		return "recording" in source
			? found.get(`rec${source.recording}`)
			: found.get(source.own ?? `stems ${source.stems}`)
	})
	// Records that are not in the file cannot be rebuilt here, but the recording is all of them
	const lacks = (exact: boolean) =>
		arrangement.tracks.some(
			(track) => !!track.recording === exact && track.clips.some((clip) => !files[clip.media])
		)
	if (
		arrangement.heard === "stems" &&
		arrangement.tracks.some((track) => track.recording) &&
		lacks(false) &&
		!lacks(true)
	) {
		arrangement.heard = "recording"
	}
	return { arrangement, audio: files }
}

/** Load a mix saved by awesomething's DJ booth or timeline, or by this package */
export async function importMixFile(file: File, audio: File[] = []): Promise<ImportedArrangement> {
	const { arrangement, audio: files } = await readMixFile(await listBlobArchive(file))
	const supplied = matchMedia(arrangement.media, audio)
	return { arrangement, files: files.map((held, index) => held ?? supplied[index]) }
}

/** Write a mix file that awesomething's timeline can open too */
export async function createMixFile(
	arrangement: AudioArrangement,
	audio: readonly (ArrangementAudio | undefined)[],
	{ id = crypto.randomUUID() as string, file = `${arrangement.title}.awmix` } = {}
): Promise<Blob> {
	const entries: { name: string; data: BlobPart }[] = []
	const list: MixFile["audio"] = []
	const media = arrangement.media.map((item, index) => {
		const held = audio[index]
		if (!held) {
			return item
		}
		// The audio travels in the file, so it no longer depends on where a booth kept it
		const { source: _, ...rest } = item
		if (held instanceof Blob) {
			const name = `audio/${list.length}`
			entries.push({ name, data: held })
			list.push({
				keys: index,
				name,
				type: held.type,
				file: held instanceof File ? held.name : item.name
			})
			return rest
		}
		const stems = `${id}-${index}`
		const segments = held.segments.map((data, segment) => {
			const name = `stems/${index}/${segment}`
			entries.push({ name, data })
			return name
		})
		list.push({ stems, segments, seconds: held.seconds, duration: held.duration })
		return { ...rest, source: { stems } }
	})
	const mix: MixFile["mix"] = {
		id,
		added: Date.now(),
		file,
		session: { ...arrangement, media },
		original: arrangement.tracks.map(({ volume, pan, mute, solo }) => ({
			volume,
			pan,
			mute,
			solo
		}))
	}
	const data = JSON.stringify({ version: 1, mix, audio: list } satisfies MixFile)
	return createBlobArchive([{ name: "mix.json", data }, ...entries])
}
