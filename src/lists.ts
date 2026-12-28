/** What happens in an arrangement, as text: a tracklist, a cue sheet and every event */
import type { ArrangementSection, AudioArrangement } from "./arrangement.ts"

const two = (value: number) => String(value).padStart(2, "0")
export function clockTime(seconds: number): string {
	const total = Math.floor(seconds + 1e-6)
	const minutes = Math.floor(total / 60),
		hours = Math.floor(minutes / 60)
	return `${hours ? `${hours}:${two(minutes % 60)}` : minutes}:${two(total % 60)}`
}
// awesomething's booth credits a listener's own files to this
const known = (artist?: string) => (artist && artist !== "Loaded media" ? artist : "")
const titleOf = ({ title, name }: Partial<ArrangementSection>) => title ?? (name || "Marker")
const credit = (section: ArrangementSection) =>
	[known(section.artist), titleOf(section)].filter(Boolean).join(" — ")

export const createTracklist = ({ title, sections }: AudioArrangement) =>
	[
		title,
		"",
		...sections.map((section) => `${clockTime(section.start)}  ${credit(section)}`),
		""
	].join("\r\n")

/** A cue sheet for a mixdown. Its first track must be at zero, and its times only go forward. */
export function createCueSheet(arrangement: AudioArrangement, file: string, kind = "WAVE"): string {
	const quote = (text: string) => `"${text.replace(/["\r\n]/g, "'")}"`
	const lines = [`TITLE ${quote(arrangement.title)}`, `FILE ${quote(file)} ${kind}`]
	const sections: Partial<ArrangementSection>[] = arrangement.sections.length
		? arrangement.sections
		: [{ name: arrangement.title, start: 0 }]
	let last = -1
	for (const [index, section] of sections.slice(0, 99).entries()) {
		const frames = Math.max(last + 1, index ? Math.round(section.start! * 75) : 0)
		const artist = known(section.artist)
		last = frames
		lines.push(
			`  TRACK ${two(index + 1)} AUDIO`,
			`    TITLE ${quote(titleOf(section))}`,
			...(artist ? [`    PERFORMER ${quote(artist)}`] : []),
			`    INDEX 01 ${two(Math.floor(frames / 4500))}:${two(Math.floor(frames / 75) % 60)}:${two(frames % 75)}`
		)
	}
	return `${lines.join("\r\n")}\r\n`
}

export interface ArrangementEvent {
	time: number
	deck: string
	event: string
	detail: string
}
const SLIDERS = ["Gain", "High", "Mid", "Low", "Filter", "Level"]
const KILLS = ["High", "Mid", "Low"]
const EFFECTS = ["Low-pass", "Delay", "Reverb"]

/** Every event in order. A DJ set's include each move of the mixer. */
export function listEvents(arrangement: AudioArrangement): ArrangementEvent[] {
	const { sections, booth, tracks, media } = arrangement
	const events: ArrangementEvent[] = []
	const add = (time: number, deck: string, event: string, detail = "") =>
		events.push({ time: Math.max(0, time), deck, event, detail })
	for (const section of sections) {
		add(section.start, section.side ?? "", booth ? "Record" : "Marker", credit(section))
	}
	for (const { time, name } of arrangement.hits ?? []) {
		add(time, "", "Pad", name)
	}
	if (!booth) {
		return events.sort((a, b) => a.time - b.time)
	}
	for (const side of ["A", "B"]) {
		// A deck's stems share its moves, so one of them tells the story
		const seen = new Set<number>()
		const clips = tracks
			.filter(({ group }) => group === `Deck ${side}`)
			.flatMap((track) => track.clips)
			.sort((a, b) => a.start - b.start)
			.filter(({ start }) => !seen.has(start) && seen.add(start))
		let end = -Infinity,
			hand = false
		for (const clip of clips) {
			const { duration } = media[clip.media]
			const at = clockTime(clip.reversed ? duration - clip.offset : clip.offset)
			const joined = clip.start - end < 0.06,
				long = clip.duration > 0.1
			if (clip.scratch) {
				add(clip.start, side, "Scratch", `${clip.duration.toFixed(1)} s from ${at}`)
			} else if (long || !joined) {
				if (!joined && end > 0) {
					add(end, side, "Stop")
				}
				const event = !joined ? "Play" : hand ? "Let go" : "Jump"
				add(clip.start, side, event, `${clip.reversed ? "backwards " : ""}from ${at}`)
			}
			if (clip.scratch || long) {
				hand = !!clip.scratch
			}
			end = clip.start + clip.duration
		}
		if (end > 0) {
			add(end, side, "Stop")
		}
	}
	const onOff = (on: unknown) => (on ? "on" : "off")
	for (const [index, now] of booth.slice(1).entries()) {
		const before = booth[index]
		const move = (deck: string, name: string, from: unknown, to: unknown, unit = "") => {
			if (from !== to) {
				add(now.time, deck, name, `${from}${unit} to ${to}${unit}`)
			}
		}
		const pins = (state: typeof now) =>
			state.routing.pins.map(([key, value]) => `${key} ${value}%`).join(", ") || "none"
		move("", "Crossfader", before.routing.position, now.routing.position, "%")
		move("", "Crossfade curve", before.routing.curve, now.routing.curve)
		move("", "Stem fades", pins(before), pins(now))
		for (const [d, deck] of now.decks.entries()) {
			const old = before.decks[d],
				side = "AB"[d]
			SLIDERS.forEach((name, k) => move(side, name, old.sliders[k], deck.sliders[k]))
			KILLS.forEach((name, k) =>
				move(side, `${name} kill`, onOff(old.kills[k]), onOff(deck.kills[k]))
			)
			move(side, "Key lock", onOff(old.keyLock), onOff(deck.keyLock))
			move(side, "Key", old.transpose, deck.transpose)
			// Another record
			if (old.mix.length !== deck.mix.length) {
				continue
			}
			const stems = tracks.filter(({ group }) => group === `Deck ${side}`)
			for (const [k, mix] of deck.mix.entries()) {
				const name = stems[k]?.name ?? `Stem ${k + 1}`
				for (const [key, value] of Object.entries(mix)) {
					if (typeof value === "number" || typeof value === "boolean") {
						move(side, `${name} ${key}`, old.mix[k][key], value)
					}
				}
				EFFECTS.forEach((effect, e) =>
					move(
						side,
						`${name} ${effect.toLowerCase()}`,
						old.effects?.[k]?.[e] ?? "",
						deck.effects?.[k]?.[e] ?? ""
					)
				)
			}
		}
	}
	return events.sort((a, b) => a.time - b.time)
}

/** Every event as CSV, for a spreadsheet */
export function createEventList(arrangement: AudioArrangement): string {
	const cell = (value: string) => {
		// A leading = + - or @ would run as a formula
		const text = value.replace(/^[=+\-@\t\r]/, "'$&")
		return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
	}
	const rows = listEvents(arrangement).map(({ time, deck, event, detail }) => [
		time.toFixed(3),
		clockTime(time),
		deck,
		event,
		detail
	])
	const lines = [["Seconds", "Time", "Deck", "Event", "Detail"], ...rows]
	return `﻿${lines.map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`
}
