import { expect, test, type Page } from "@playwright/test"
import type { DecodeAudio } from "../../src/audio.ts"
import type { AudiobusTimelineElement } from "../../src/element.ts"
import { createMixFile } from "../../src/mix-file.ts"
import { encodeWav } from "../../src/wav.ts"
import { boothSet } from "../fixtures/set.ts"
import { song } from "../fixtures/song.ts"

declare global {
	interface Window {
		device: NonNullable<AudiobusTimelineElement["device"]>
	}
}

/** The demo page with the song open. Its audio is made here, so nothing is decoded. */
async function open(page: Page) {
	await page.setViewportSize({ width: 1300, height: 1000 })
	await page.goto("/")
	await page.waitForSelector(".audiobus-timeline")
	await page.evaluate((arrangement) => {
		const element = document.querySelector("audiobus-timeline") as AudiobusTimelineElement
		const device = element.device!,
			context = device.options.audioContext
		window.device = device
		const sounds = arrangement.media.map(({ duration }, index) => {
			const rate = context.sampleRate
			const buffer = context.createBuffer(1, duration * rate, rate),
				data = buffer.getChannelData(0)
			for (let i = 0; i < data.length; i++) {
				const beat = ((i / rate) * 2) % 1
				const level = index < 2 ? Math.exp(-beat * (index ? 2 : 6)) : 0.5
				data[i] = 0.6 * level * Math.sin((i / rate) * 2 * Math.PI * [110, 55, 220][index])
			}
			return buffer
		})
		// A file stands for its sound by its size
		const decode: DecodeAudio = async (_, bytes) => sounds[bytes.byteLength]
		device.timeline.player["options"].decode = decode
		Object.assign(device.timeline, { decode })
		const files = sounds.map((_, index) => new Blob([new Uint8Array(index)]))
		device.timeline.load(arrangement, files)
	}, song())
	await expect.poll(() => page.evaluate(() => window.device.timeline.peaks.size)).toBe(3)
}
const project = (page: Page) => page.evaluate(() => window.device.timeline.project!)
/** Where a time and a height down a row are on the page */
async function place(page: Page, time: number, row: number, down = 40) {
	const lanes = (await page.locator(".at-scroll").boundingBox())!
	const head = (await page.locator(".at-head").nth(row).boundingBox())!
	return {
		x: head.x + head.width + (time * (lanes.width - head.width - 14)) / 24,
		y: head.y + down
	}
}
async function drag(
	page: Page,
	from: { x: number; y: number },
	to: { x: number; y: number },
	approve = true
) {
	await page.mouse.move(from.x, from.y)
	await page.mouse.down()
	await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2)
	await page.mouse.move(to.x, to.y, { steps: 4 })
	if (approve) {
		await page.mouse.up()
	}
}
// Rows: tempo, then the tracks
const DRUMS = 1,
	BASS = 2,
	PADS = 3

test("shows the mix", async ({ page }) => {
	await open(page)
	await expect(page.locator(".at-head")).toHaveCount(4)
	await page.screenshot({ path: "test-results/mix.png" })
	await page.getByRole("button", { name: "Show Bass automation" }).click()
	await expect(page.locator(".at-lane-head")).toHaveText(["Tempo", "Volume", "Pan"])
	await page.screenshot({ path: "test-results/automation.png" })
})
test("moves clips between tracks, makes crossfades and undoes them", async ({ page }) => {
	await open(page)
	await drag(page, await place(page, 12, DRUMS), await place(page, 11, DRUMS))
	let { tracks } = await project(page)
	expect(tracks[0].clips[1].start).toBeCloseTo(7, 1)
	expect(tracks[0].clips[0].fadeOut).toBeCloseTo(8 - tracks[0].clips[1].start, 6)
	expect(tracks[0].clips[1]).toMatchObject({ curveIn: 2 })
	await page.screenshot({ path: "test-results/crossfade.png" })
	await page.keyboard.press("Control+z")
	tracks = (await project(page)).tracks
	expect(tracks[0].clips.map(({ start, fadeIn }) => [start, fadeIn])).toEqual([
		[0, 0],
		[8, 0]
	])
	await drag(page, await place(page, 2, DRUMS), await place(page, 2, BASS))
	tracks = (await project(page)).tracks
	expect(tracks.map(({ clips }) => clips.length)).toEqual([1, 2, 2])
	expect(tracks[1].clips[0].start).toBe(0)
})
test("trims, fades, splits and cancels", async ({ page }) => {
	await open(page)
	await drag(page, await place(page, 16, BASS), await place(page, 14, BASS))
	expect((await project(page)).tracks[1].clips[0].duration).toBeCloseTo(10, 1)
	await drag(page, await place(page, 17, PADS, 8), await place(page, 15, PADS, 8))
	expect((await project(page)).tracks[2].clips[1].fadeOut).toBeCloseTo(5, 1)
	await drag(page, await place(page, 9, BASS), await place(page, 18, BASS), false)
	expect((await project(page)).tracks[1].clips[0].start).toBeGreaterThan(8)
	await page.keyboard.press("Escape")
	await page.mouse.up()
	expect((await project(page)).tracks[1].clips[0].start).toBe(4)
	const at = await place(page, 10, DRUMS, 62)
	await page.mouse.click(at.x, at.y)
	await page.evaluate(() => window.device.seek(10))
	await page.keyboard.press("s")
	expect((await project(page)).tracks[0].clips).toHaveLength(3)
	await page.keyboard.press("Delete")
	expect((await project(page)).tracks[0].clips).toHaveLength(2)
})
test("adds, moves and deletes automation points", async ({ page }) => {
	await open(page)
	await page.getByRole("button", { name: "Show Drums automation" }).click()
	const lane = DRUMS + 1
	const points = async () => (await project(page)).tracks[0].volumeEnvelope
	const one = await place(page, 4, lane, 15),
		two = await place(page, 12, lane, 15)
	await page.mouse.dblclick(one.x, one.y)
	await page.mouse.dblclick(two.x, two.y)
	expect(await points()).toHaveLength(2)
	await drag(page, two, await place(page, 14, lane, 40))
	const moved = (await points())!
	expect(moved[1].time).toBeCloseTo(14, 1)
	expect(moved[1].value).toBeLessThan(moved[0].value)
	// The line between takes both with it
	const middle = await place(page, 4.5, lane, 16)
	await drag(page, middle, { x: middle.x, y: middle.y + 8 })
	expect((await points())![0].value).toBeLessThan(moved[0].value)
	await page.screenshot({ path: "test-results/points.png" })
	const held = (await points())![0]
	const unit = Math.sqrt(held.value / 2)
	const gone = await place(page, held.time, lane, 7 + (1 - unit) * 38)
	await page.mouse.dblclick(gone.x, gone.y)
	expect(await points()).toHaveLength(1)
})
test("zooms about the pointer, scrolls and loops", async ({ page }) => {
	await open(page)
	const at = await place(page, 8, DRUMS)
	await page.mouse.move(at.x, at.y)
	await page.keyboard.down("Control")
	for (let i = 0; i < 4; i++) {
		await page.mouse.wheel(0, -200)
	}
	await page.keyboard.up("Control")
	const scroller = page.locator(".at-scroll")
	await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(900)
	await page.screenshot({ path: "test-results/zoomed.png" })
	await page.getByRole("button", { name: "Fit" }).click()
	await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(0)
	const ruler = (await page.locator(".at-corner").boundingBox())!
	const from = { x: (await place(page, 4, DRUMS)).x, y: ruler.y + 40 }
	await drag(page, from, { x: (await place(page, 8, DRUMS)).x, y: from.y })
	expect(await page.evaluate(() => window.device.timeline.loop)).toEqual([8, 16])
})
test("plays on through an edit, in time", async ({ page }) => {
	await open(page)
	await page.evaluate(() => window.device.toggle())
	await expect.poll(() => page.evaluate(() => window.device.timeline.time)).toBeGreaterThan(0.5)
	const before = await page.evaluate(() => ({
		time: window.device.timeline.player.timeAt(window.device.options.audioContext.currentTime)!,
		clock: window.device.options.audioContext.currentTime
	}))
	await drag(page, await place(page, 12, BASS), await place(page, 14, BASS))
	await page.waitForTimeout(400)
	const after = await page.evaluate(() => ({
		time: window.device.timeline.player.timeAt(window.device.options.audioContext.currentTime)!,
		clock: window.device.options.audioContext.currentTime,
		level: window.device.timeline.player.level(0),
		heard: window.device.timeline.player.arrangement === window.device.timeline.arrangement
	}))
	expect(after.time - before.time).toBeCloseTo(after.clock - before.clock, 3)
	expect(after.heard).toBe(true)
})
test("edits by keyboard and inspector", async ({ page }) => {
	await open(page)
	await page.locator(".at-scroll").focus()
	await page.keyboard.press("ArrowDown")
	await page.keyboard.press("]")
	await expect(page.getByRole("status").filter({ hasText: "bass.wav, bar 3.1" })).toBeVisible()
	await expect(page.locator(".at-inspector h4")).toHaveText("bass.wav")
	await page.keyboard.press("Alt+ArrowRight")
	expect((await project(page)).tracks[1].clips[0].start).toBeGreaterThan(4)
	await page.keyboard.press("Control+d")
	expect((await project(page)).tracks[1].clips).toHaveLength(2)
	await page.getByText("Mixer", { exact: true }).click()
	await expect(page.locator(".at-channel")).toHaveCount(3)
	await page.screenshot({ path: "test-results/mixer.png", fullPage: true })
})
test("keeps edits for the next visit, and when its file is opened again", async ({ page }) => {
	const rate = 44100
	const wave = Float32Array.from({ length: rate * 2 }, (_, i) => 0.5 * Math.sin(i / 20))
	const sound = new File([encodeWav(wave, wave, rate)], "drums.wav", { type: "audio/wav" })
	const made = song()
	const mix = await createMixFile(made, [sound, sound, sound])
	const url = `data:application/zip;base64,${Buffer.from(await mix.arrayBuffer()).toString("base64")}`
	await page.goto("/")
	const choose = async () => {
		await page.waitForSelector(".audiobus-timeline")
		await page.evaluate(async (from) => {
			const element = document.querySelector("audiobus-timeline") as AudiobusTimelineElement
			const data = await (await fetch(from)).blob()
			await element.open([new File([data], "song.awmix")])
		}, url)
		await expect(page.locator(".at-title")).toHaveText("Song")
		await expect.poll(() => page.locator(".at-head").count()).toBeGreaterThan(3)
	}
	const names = () => page.locator(".at-name b").allTextContents()
	await choose()
	await page.getByRole("button", { name: "Add track" }).click()
	await expect.poll(names).toEqual(["Drums", "Track 4", "Bass", "Pads"])
	const stored = () =>
		page.evaluate(async () => {
			const open = indexedDB.open("audiobus-timeline")
			await new Promise((done) => (open.onsuccess = done))
			const all = open.result.transaction("projects").objectStore("projects").getAll()
			await new Promise((done) => (all.onsuccess = done))
			return all.result.map(({ arrangement }) => arrangement.tracks.length)
		})
	await expect.poll(stored).toEqual([4])
	await page.reload()
	await choose()
	await expect.poll(names).toEqual(["Drums", "Track 4", "Bass", "Pads"])
	await page.getByRole("button", { name: "Discard edits" }).click()
	await expect.poll(names).toEqual(["Drums", "Bass", "Pads"])
	await page.getByRole("button", { name: "Undo" }).click()
	await expect.poll(names).toEqual(["Drums", "Track 4", "Bass", "Pads"])
})
test("adds audio where it is dropped", async ({ page }) => {
	await open(page)
	const at = await place(page, 20, BASS)
	await page.evaluate(
		({ x, y }) => {
			const data = new DataTransfer()
			data.items.add(new File([new Uint8Array(1)], "hit.wav", { type: "audio/wav" }))
			const target = document.elementFromPoint(x, y)!
			const event = {
				dataTransfer: data,
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y
			}
			target.dispatchEvent(new DragEvent("drop", event))
		},
		{ x: at.x, y: at.y }
	)
	await expect.poll(async () => (await project(page)).tracks[1].clips.length).toBe(2)
	const { tracks, media } = await project(page)
	expect(tracks[1].clips[1].start).toBeCloseTo(20, 0)
	expect(media[tracks[1].clips[1].media].name).toBe("hit.wav")
})
test("shows a DJ set's crossfader and decks on a narrow screen", async ({ page }) => {
	await open(page)
	await page.setViewportSize({ width: 420, height: 900 })
	await page.evaluate((set) => window.device.timeline.load(set, []), boothSet())
	await expect(page.locator(".at-head").first()).toHaveText("Crossfader")
	await page.screenshot({ path: "test-results/booth.png" })
	const wide = await page.evaluate(() => document.documentElement.scrollWidth)
	expect(wide).toBeLessThanOrEqual(420)
})
