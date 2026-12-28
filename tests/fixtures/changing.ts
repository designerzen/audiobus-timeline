import type { AudioArrangement } from "../../src/arrangement.ts"

/** A loop across a tempo change, and a reversed one-shot that starts before bar one */
export const changing: AudioArrangement = {
	title: "Changing",
	artist: "",
	ppq: 768,
	bpm: 120,
	key: null,
	warnings: [],
	duration: 3.6,
	meter: { numerator: 4, denominator: 4 },
	tempos: [
		{ tick: 0, time: 0, bpm: 120 },
		{ tick: 3072, time: 2, bpm: 150 }
	],
	sections: [{ name: "One", start: 0, end: 2 }],
	media: [
		{
			path: "C:\\loops\\clicks.wav",
			name: "clicks.wav",
			duration: 2,
			type: "loop",
			beats: 4,
			tempo: 120,
			root: null
		},
		{
			path: "C:\\hits\\ramp.wav",
			name: "ramp.wav",
			duration: 1,
			type: "oneshot",
			beats: 0,
			tempo: 0,
			root: null
		}
	],
	tracks: [0, 1].map((media) => ({
		id: media,
		name: media ? "Hit" : "Loop",
		group: "",
		volume: 1,
		pan: 0,
		mute: false,
		solo: false,
		volumeEnvelope: null,
		panEnvelope: null,
		clips: [
			{
				media,
				start: media ? -0.5 : 1,
				duration: media ? 1 : 2.6,
				offset: 0,
				reversed: media === 1,
				pitch: 0,
				gain: 1,
				fadeIn: 0,
				fadeOut: 0,
				curveIn: 1,
				curveOut: 1
			}
		]
	}))
}
