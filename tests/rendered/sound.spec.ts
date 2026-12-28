import { expect, test, type Page } from "@playwright/test"
import type { AudiobusTimelineElement } from "../../src/element.ts"

declare global {
	interface Window {
		/** Times on the audio clock at which clicks came out */
		clicks(): number[]
		device: NonNullable<AudiobusTimelineElement["device"]>
		context: AudioContext
		/** Run a transport for a while. Resolves to when each quarter note was due. */
		transport(seconds: number, bpm: (step: number) => number): Promise<number[]>
	}
}

/** The demo page with a project of one loop, a click on every beat, and its output recorded */
async function open(page: Page) {
	await page.goto("/")
	await page.evaluate(async () => {
		const element = document.querySelector("audiobus-timeline") as AudiobusTimelineElement
		await customElements.whenDefined("audiobus-timeline")
		const device = element.device!,
			context = device.options.audioContext
		Object.assign(window, { device, context })
		const code = `registerProcessor("tap", class extends AudioWorkletProcessor {
			process([input]) {
				const data = input[0]
				for (let i = 0; data && i < data.length; i++) {
					if (Math.abs(data[i]) < 0.25) continue
					const frame = currentFrame + i
					if (frame - (this.last ?? -1e9) > sampleRate * 0.05) this.port.postMessage(frame / sampleRate)
					this.last = frame
				}
				return true
			}
		})`
		await context.audioWorklet.addModule(
			URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
		)
		const tap = new AudioWorkletNode(context, "tap"),
			clicks: number[] = []
		tap.port.onmessage = ({ data }) => clicks.push(data)
		device.output.connect(tap)
		tap.connect(context.destination)
		window.clicks = () => clicks

		const rate = context.sampleRate
		const loop = context.createBuffer(1, rate * 2, rate)
		for (let beat = 0; beat < 4; beat++) {
			for (let i = 0; i < 400; i++) {
				loop.getChannelData(0)[beat * (rate / 2) + i] =
					0.9 * Math.cos(i * 0.4) * Math.exp(-i / 90)
			}
		}
		const media = {
			path: "clicks.wav",
			name: "clicks.wav",
			duration: 2,
			tempo: 120,
			root: null
		}
		device.options.decode = undefined
		// Decoding is not what is tested, so hand the buffer over as it is
		device.timeline.player["options"].decode = async () => loop
		device.timeline.load(
			{
				title: "Clicks",
				artist: "",
				ppq: 960,
				bpm: 120,
				meter: { numerator: 4, denominator: 4 },
				key: null,
				tempos: [{ tick: 0, time: 0, bpm: 120 }],
				sections: [{ name: "Middle", start: 1, end: 2.5 }],
				media: [{ ...media, type: "loop", beats: 4 }],
				tracks: [
					{
						id: 1,
						name: "Clicks",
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
								duration: 60,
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
				],
				warnings: [],
				duration: 60
			},
			[new Blob(["clicks"])]
		)
		await device.timeline.loadPeaks()
		window.transport = async (seconds, bpm) => {
			const beats: number[] = [],
				end = context.currentTime + seconds
			let step = 0,
				next = context.currentTime + 0.1
			while (context.currentTime < end) {
				while (next < context.currentTime + 0.1) {
					const tempo = bpm(step)
					if (step % 4 === 0) {
						beats.push(next)
					}
					device.onClockTick({
						step,
						bpm: tempo,
						triggerAt: next,
						stepDuration: 15 / tempo
					})
					step++
					next += 15 / tempo
				}
				await new Promise((done) => setTimeout(done, 20))
			}
			device.stopClock()
			return beats
		}
		await context.resume()
	})
}
/** How far each time is from the nearest of some others */
const apart = (times: number[], from: number[]) =>
	times.map((time) => Math.min(...from.map((other) => Math.abs(other - time))))

test("a loop lands on the transport's beats at another tempo", async ({ page }) => {
	await open(page)
	const beats = await page.evaluate(() => window.transport(5, () => 100))
	const clicks = await page.evaluate(() => window.clicks())
	expect(clicks.length).toBeGreaterThan(5)
	expect(Math.max(...apart(clicks, beats))).toBeLessThan(0.012)
})

test("it finds the beat again after the tempo changes", async ({ page }) => {
	await open(page)
	const beats = await page.evaluate(() => window.transport(7, (step) => (step < 12 ? 120 : 90)))
	const clicks = await page.evaluate(() => window.clicks())
	const late = clicks.filter((time) => time > beats[5] - 0.1)
	expect(late.length).toBeGreaterThan(3)
	expect(Math.max(...apart(late, beats))).toBeLessThan(0.012)
})

test("a section repeats without losing time", async ({ page }) => {
	await open(page)
	await page.evaluate(async () => {
		window.device.seek(1.1)
		window.device.repeat(true)
		window.device.seek(1)
		window.device.toggle()
		await new Promise((done) => setTimeout(done, 5000))
		window.device.toggle()
	})
	const clicks = await page.evaluate(() => window.clicks())
	// Three beats long, so every beat still falls half a second after the last
	const gaps = clicks.slice(1).map((time, index) => time - clicks[index])
	expect(gaps.length).toBeGreaterThan(7)
	for (const gap of gaps) {
		expect(gap).toBeCloseTo(0.5, 3)
	}
})
