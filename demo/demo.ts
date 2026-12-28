import { AudiobusTimelineElement, defineTimelineElement } from "../index.ts"
import { encodeWav } from "../src/wav.ts"
import projectUrl from "../tests/fixtures/DrumRollUpDemo.acd?url"

defineTimelineElement()
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const run = find<HTMLButtonElement>("run"),
	tempo = find<HTMLInputElement>("bpm")
const audioContext = new AudioContext()
const timeline = new AudiobusTimelineElement()
timeline.options = { audioContext, keep: true, getBpm: () => tempo.valueAsNumber || 120 }
document.querySelector("main")!.append(timeline)

/** A minimal transport: a sixteenth at a time, a little ahead of when each sounds */
let clock: ReturnType<typeof setInterval> | undefined
run.addEventListener("click", async () => {
	if (clock) {
		clearInterval(clock)
		clock = undefined
		timeline.device?.stopClock()
		run.textContent = "Start transport"
		return
	}
	await audioContext.resume()
	run.textContent = "Stop transport"
	let step = 0,
		next = audioContext.currentTime + 0.1
	clock = setInterval(() => {
		while (next < audioContext.currentTime + 0.1) {
			const bpm = tempo.valueAsNumber || 120
			const stepDuration = 15 / bpm
			timeline.device?.onClockTick({ step: step++, bpm, triggerAt: next, stepDuration })
			next += stepDuration
		}
	}, 25)
})

/** Two bars of drums for the example project, whose own loop is not free to share */
function drums(): File {
	const rate = 44100,
		beat = (60 / 139.557) * rate
	const data = new Float32Array(Math.round(beat * 4))
	const hit = (at: number, length: number, sound: (time: number) => number) => {
		const from = Math.round(at * beat)
		for (let i = 0; i < length * rate && from + i < data.length; i++) {
			data[from + i] += sound(i / rate) * Math.exp((-6 * i) / (length * rate))
		}
	}
	const noise = () => Math.random() * 2 - 1
	for (const at of [0, 1.5, 2.5]) {
		hit(
			at,
			0.28,
			(time) => 0.8 * Math.sin(2 * Math.PI * (50 * time + 9 * (1 - Math.exp(-time * 30))))
		)
	}
	for (const at of [1, 3]) {
		hit(at, 0.2, () => 0.4 * noise())
	}
	for (let at = 0; at < 4; at += 0.5) {
		hit(at, 0.04, () => 0.18 * noise())
	}
	return new File([encodeWav(data, data, rate)], "Break Pattern c.wav", { type: "audio/wav" })
}
find("example").addEventListener("click", async () => {
	const project = await (await fetch(projectUrl)).blob()
	await timeline.open([new File([project], "Drum roll.acd"), drums()])
})
