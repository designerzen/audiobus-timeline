import type {
	ArrangementClip,
	ArrangementPoint,
	ArrangementTrack,
	AudioArrangement
} from "../../src/arrangement.ts"

const clip = (media: number, start: number, duration: number, more = {}): ArrangementClip => ({
	media,
	start,
	duration,
	offset: 0,
	reversed: false,
	pitch: 0,
	gain: 1,
	fadeIn: 0,
	fadeOut: 0,
	curveIn: 1,
	curveOut: 1,
	...more
})
const track = (
	id: number,
	name: string,
	clips: ArrangementClip[],
	more = {}
): ArrangementTrack => ({
	id,
	name,
	group: "",
	volume: 1,
	pan: 0,
	mute: false,
	solo: false,
	volumeEnvelope: null,
	panEnvelope: null,
	clips,
	...more
})
const point = (time: number, value: number, curve = 1): ArrangementPoint => ({ time, value, curve })

/** A short song with a crossfade, fades, automation and a change of tempo */
export const song = (): AudioArrangement => ({
	title: "Song",
	artist: "Nobody",
	ppq: 960,
	bpm: 120,
	meter: { numerator: 4, denominator: 4 },
	key: null,
	tempos: [
		{ tick: 0, time: 0, bpm: 120 },
		{ tick: 960 * 32, time: 16, bpm: 140 }
	],
	sections: [
		{ name: "Intro", start: 0, end: 8 },
		{ name: "Verse", start: 8, end: 16 },
		{ name: "Drop", start: 16, end: null }
	],
	media: ["drums", "bass", "pad"].map((name) => ({
		path: `${name}.wav`,
		name: `${name}.wav`,
		duration: name === "pad" ? 12 : 2,
		type: name === "pad" ? "oneshot" : "loop",
		beats: name === "pad" ? 0 : 4,
		tempo: name === "pad" ? 0 : 120,
		root: null
	})),
	tracks: [
		track(1, "Drums", [clip(0, 0, 8), clip(0, 8, 16)]),
		track(2, "Bass", [clip(1, 4, 12, { fadeIn: 2, curveIn: -2 })], {
			volume: 0.8,
			volumeEnvelope: [point(4, 0.3), point(8, 1, 0), point(12, 0.6, 4), point(15, 1.2)]
		}),
		track(3, "Pads", [
			clip(2, 0, 10, { fadeOut: 2, curveOut: -2 }),
			clip(2, 8, 12, { fadeIn: 2, curveIn: 2, fadeOut: 3, gain: 0.7 })
		])
	],
	warnings: [],
	duration: 24
})
