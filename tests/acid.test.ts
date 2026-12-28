import { readFileSync } from "node:fs"
import { zipSync } from "fflate"
import { describe, expect, it } from "vitest"
import { parseAcidProject } from "../src/acid/acid-project.ts"
import { clipTimeMap, matchMedia } from "../src/arrangement.ts"
import { importAcidFile, isAcidFile } from "../src/import.ts"
import { changing } from "./fixtures/changing.ts"

// A project published with ACID2REAPER, under the MIT license beside it
const demo = new Uint8Array(readFileSync(new URL("./fixtures/DrumRollUpDemo.acd", import.meta.url)))
const file = (data: string | Uint8Array, name: string) => new File([data as BlobPart], name)

describe("ACID projects", () => {
	it("reads tempo, tracks, levels and clip times", () => {
		const project = parseAcidProject(demo, "Demo.acd")
		expect(project).toMatchObject({ title: "Demo", bpm: 120 })
		expect(project.duration).toBeCloseTo(8, 3)
		expect(project.tracks).toHaveLength(1)
		expect(project.tracks[0].volume).toBeCloseTo(0.5, 2)
		const { clips } = project.tracks[0]
		expect(clips).toHaveLength(15)
		for (const [i, start] of [0, 2, 3, 4, 4.5, 5, 5.5, 6, 6.25].entries()) {
			expect(clips[i].start).toBeCloseTo(start, 3)
		}
		expect(project.media.map((media) => media.name)).toEqual(["Break Pattern c.WAV"])
	})
	it("rejects other files, old projects and cut-off ones", () => {
		expect(() => parseAcidProject(new Uint8Array(0))).toThrow("not an ACID project")
		expect(() => parseAcidProject(new Uint8Array(64))).toThrow("not an ACID project")
		const old = new Uint8Array(64)
		old.set(new TextEncoder().encode("RIFF0000ACID"))
		expect(() => parseAcidProject(old)).toThrow("ACID 1 or 2")
		expect(() => parseAcidProject(demo.subarray(0, 3000))).toThrow("damaged or incomplete")
	})
	it("pairs an .acd with the audio passed in, and says what is missing", async () => {
		const audio = file("audio", "Break_Pattern_c.wav")
		const found = await importAcidFile(file(demo, "Demo.acd"), [file("x", "other.wav"), audio])
		expect(found.files[0]).toBe(audio)
		expect((await importAcidFile(file(demo, "Demo.acd"))).files).toEqual([undefined])
	})
	it("reads an .acd-zip with its own audio, stored or compressed", async () => {
		const contents = {
			"Songs/Demo.acd": demo,
			"Songs/Break Pattern c.WAV": new TextEncoder().encode("a".repeat(500))
		}
		for (const level of [0, 6] as const) {
			const zip = file(zipSync(contents, { level }), "Demo.acd-zip")
			const { arrangement, files } = await importAcidFile(zip)
			expect(arrangement.title).toBe("Demo")
			expect(files[0]?.name).toBe("Break Pattern c.WAV")
			expect(await files[0]!.text()).toBe("a".repeat(500))
		}
		const empty = zipSync({ "a.wav": new Uint8Array(4) })
		await expect(importAcidFile(file(empty, "a.acd-zip"))).rejects.toThrow("no ACID project")
		await expect(importAcidFile(file("PK junk", "a.acd-zip"))).rejects.toThrow("damaged")
	})
	it("recognises the names ACID gives projects", () => {
		const names = ["a.acd", "A.ACD-ZIP", "a.acd-bak", "a.wav"]
		expect(names.map((name) => isAcidFile({ name }))).toEqual([true, true, true, false])
	})
})

describe("audio arrangements", () => {
	it("stretches a loop to each tempo it crosses", () => {
		const points = clipTimeMap(changing.tracks[0].clips[0], changing)
		expect(points[1]).toEqual([1, 1])
		expect(points[2][1]).toBeCloseTo(1 + 1.6 * 1.25, 9)
		expect(clipTimeMap(changing.tracks[1].clips[0], changing)[1]).toEqual([1, 1])
	})
	it("prefers the file whose folders match", () => {
		const right = { name: "clicks.wav", webkitRelativePath: "x/loops/clicks.wav" }
		const wrong = { name: "clicks.wav", webkitRelativePath: "x/old/clicks.wav" }
		expect(matchMedia(changing.media, [wrong, right])).toEqual([right, undefined])
	})
})
