import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { createBlobArchive, listBlobArchive } from "../src/archive.ts"
import { arrangementFromAudio, detectArrangementFile, importArrangement } from "../src/import.ts"
import { createMixFile } from "../src/mix-file.ts"
import { boothSet } from "./fixtures/set.ts"

const acid = readFileSync(new URL("./fixtures/DrumRollUpDemo.acd", import.meta.url))
/** A mix file as awesomething's booth writes one, whose records stay on its own site */
const fromBooth = async (audio: object[], entries: { name: string; data: string }[]) => {
	const mix = { id: "a", added: 0, file: "Friday", session: boothSet(), original: [] }
	const data = JSON.stringify({ version: 1, mix, audio })
	return new File(
		[await createBlobArchive([{ name: "mix.json", data }, ...entries])],
		"Friday.awmix"
	)
}

describe("mix files", () => {
	it("plays a set's recording when its records are not in the file", async () => {
		const mix = await fromBooth(
			[{ keys: "rec0", name: "audio/0", type: "audio/wav" }],
			[{ name: "audio/0", data: "sound" }]
		)
		const { arrangement, files } = await importArrangement(mix)
		expect(arrangement.heard).toBe("recording")
		expect(files[0]).toBeUndefined()
		expect(await (files[1] as File).text()).toBe("sound")
	})
	it("comes back from a file as it went in", async () => {
		const set = boothSet()
		const stem = { segments: [new Blob(["one"]), new Blob(["two"])], seconds: 6, duration: 10 }
		const made = await createMixFile(set, [stem, new File(["all"], "all.wav")])
		// The name does not matter
		const { arrangement, files } = await importArrangement(new File([made], "mix.zip"))
		expect(arrangement.heard).toBe("stems")
		expect(arrangement.tracks).toEqual(set.tracks)
		expect(files[0]).toMatchObject({ seconds: 6, duration: 10 })
		const { segments } = files[0] as typeof stem
		expect(await Promise.all(segments.map((one) => one.text()))).toEqual(["one", "two"])
		expect((files[1] as File).name).toBe("all.wav")
	})
	it("refuses one that is newer or damaged", async () => {
		const zip = async (data: string) =>
			new File([await createBlobArchive([{ name: "mix.json", data }])], "a.awmix")
		await expect(importArrangement(await zip('{"version":2}'))).rejects.toThrow("newer")
		const cut = await fromBooth([{ keys: 1, name: "audio/0", type: "" }], [])
		await expect(importArrangement(cut)).rejects.toThrow("incomplete")
	})
})

it("tells arrangements apart by what is in them", async () => {
	expect(await detectArrangementFile(new Blob([acid]))).toBe("acid")
	const zipped = await createBlobArchive([{ name: "Songs/Demo.acd", data: acid }])
	expect(await detectArrangementFile(zipped)).toBe("acid")
	const other = await createBlobArchive([{ name: "a.mid", data: "MThd" }])
	expect(await detectArrangementFile(other)).toBeUndefined()
	expect(await detectArrangementFile(new Blob(["RIFF"]))).toBeUndefined()
	// Wave64 audio is in the same container as an ACID project
	const wave = new Uint8Array(acid)
	wave.set(new TextEncoder().encode("wave"), 24)
	expect(await detectArrangementFile(new Blob([wave]))).toBeUndefined()
})

it("lists the archives it writes", async () => {
	const zip = await createBlobArchive([
		{ name: "é.txt", data: "accents" },
		{ name: "empty", data: "" }
	])
	const entries = await listBlobArchive(zip)
	expect(entries.map(({ name }) => name)).toEqual(["é.txt", "empty"])
	expect(await (await entries[0].read()).text()).toBe("accents")
})

it("makes a recording an arrangement of one clip", () => {
	const { arrangement } = arrangementFromAudio(new File([""], "Live 1.mp3"), 61)
	expect(arrangement).toMatchObject({ title: "Live 1", duration: 61, plain: true })
})
