/** Sliders for a track's level and pan, in the units people expect */
import type { TrackLevels } from "../timeline.ts"
import type { TimelineContext } from "./context.ts"
import { createSlider, type SliderControl } from "./gadgets.ts"

/** Decibels at which a fader is shut */
export const SHUT = -60
const LOUDEST = 12
export const toDecibels = (gain: number) =>
	Math.min(LOUDEST, gain > 0.001 ? Number((20 * Math.log10(gain)).toFixed(1)) : SHUT)
export const fromDecibels = (level: number) => (level <= SHUT ? 0 : 10 ** (level / 20))

export const DECIBELS = { min: SHUT, max: LOUDEST, step: 0.5, unit: "dB" }

export interface LevelControls {
	elements: HTMLElement[]
	/** Show the track's levels as they are now */
	update(): void
}
/** `name` is put before "volume" and "pan", or left out where the track is clear */
export function createLevels(
	{ timeline, editing, arrangement }: TimelineContext,
	index: number,
	name = arrangement!.tracks[index].name
): LevelControls {
	const read = () => timeline.project!.tracks[index]
	const set = (levels: Partial<TrackLevels>) => timeline.setTrack(index, levels)
	const reset = (levels: Partial<TrackLevels>) => () => {
		set(levels)
		editing.commit("Reset level")
	}
	const volume: SliderControl = createSlider({
		label: `${name} volume`,
		value: toDecibels(read().volume),
		...DECIBELS,
		onInput: (level) => set({ volume: fromDecibels(level) }),
		onCommit: () => editing.commit("Volume"),
		onReset: reset({ volume: 1 })
	})
	const pan: SliderControl = createSlider({
		label: `${name} pan`,
		value: Math.round(read().pan * 100),
		min: -100,
		max: 100,
		step: 1,
		unit: "%",
		onInput: (value) => set({ pan: value / 100 }),
		onCommit: () => editing.commit("Pan"),
		onReset: reset({ pan: 0 })
	})
	return {
		elements: [volume.element, pan.element],
		update() {
			const track = read()
			if (track) {
				volume.set(toDecibels(track.volume))
				pan.set(Math.round(track.pan * 100))
			}
		}
	}
}
