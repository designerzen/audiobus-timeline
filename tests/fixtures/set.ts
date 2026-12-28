import type { AudioArrangement, ArrangementTrack } from "../../src/arrangement.ts"

const track = (id: number, name: string, group: string, media: number): ArrangementTrack => ({
	id,
	name,
	group,
	volume: 1,
	pan: 0,
	mute: false,
	solo: false,
	volumeEnvelope: null,
	panEnvelope: null,
	clips: [
		{
			media,
			start: 0,
			duration: 10,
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
})
const state = (time: number, position: number, high: number) => ({
	time,
	routing: { position, curve: "smooth", pins: [] },
	decks: [
		{
			sliders: [0, high, 0, 0, 0, 100],
			kills: [false, false, false],
			keyLock: false,
			transpose: 0,
			mix: [{ volume: 1 }]
		}
	]
})
const media = (name: string, source: Record<string, unknown>) => ({
	path: name,
	name,
	duration: 10,
	type: "oneshot" as const,
	beats: 0,
	tempo: 0,
	root: null,
	source
})

/** A DJ set as awesomething's booth saves one: a deck's stem and an exact recording */
export const boothSet = (): AudioArrangement => ({
	title: "Friday",
	artist: "",
	ppq: 960,
	bpm: 120,
	meter: { numerator: 4, denominator: 4 },
	key: null,
	tempos: [{ tick: 0, time: 0, bpm: 120 }],
	sections: [
		{ name: "One", title: "One", artist: "Someone", side: "A", bpm: 124, start: 0, end: null },
		{ name: "=Two", title: "=Two", artist: "Loaded media", side: "B", start: 6, end: null }
	],
	media: [
		media("One drums", { url: "/records/one.json", stem: 0 }),
		media("Friday", { recording: 0 })
	],
	tracks: [track(1, "Drums", "Deck A", 0), { ...track(2, "Recording", "", 1), recording: true }],
	warnings: [],
	duration: 10,
	booth: [state(0, 0, 0), state(3, 50, 4)],
	heard: "stems"
})
