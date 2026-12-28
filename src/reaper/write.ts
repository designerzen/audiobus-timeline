import {
	along,
	clipTimeMap,
	type ArrangementClip,
	type ArrangementPoint,
	type AudioArrangement
} from "../arrangement.ts"

/** Plain decimals: an exponent would be misread */
const decimal = (value: number) =>
	value
		.toFixed(9)
		.replace(/\.?0+$/, "")
		.replace(/^-0$/, "0")
function quoteReaper(value: string): string {
	const clean = value.replace(/[\r\n\t]/g, " ")
	const mark = ['"', "'", "`"].find((quote) => !clean.includes(quote)) ?? '"'
	return mark + (mark === '"' ? clean.replaceAll('"', "'") : clean) + mark
}
const KINDS: Record<string, string> = { mp3: "MP3", flac: "FLAC", ogg: "VORBIS", wv: "WAVPACK" }
/** Arrangement curves as REAPER's numbers for envelopes */
const SHAPES: Record<number, number> = { 0: 1, 1: 0, 2: 3, [-2]: 4, 4: 2 }
/** And for fades: a shape and its curvature, without which some shapes are straight */
const FADES_IN: Record<number, [number, number]> = {
	2: [1, 0],
	[-2]: [2, 1],
	3: [3, -1],
	[-3]: [4, 1],
	4: [5, 0]
}
const FADES_OUT: Record<number, [number, number]> = {
	2: [2, -1],
	[-2]: [1, 0],
	3: [4, -1],
	[-3]: [3, 1],
	4: [5, 0]
}
const fade = (seconds: number, [shape, curvature]: [number, number] = [0, 0]) =>
	`${shape} ${decimal(seconds)} 0 ${shape} 0 ${curvature} ${curvature}`

const envelope = (name: string, points: ArrangementPoint[] | null, sign = 1) =>
	points
		? [
				`<${name}`,
				"ACT 1 -1",
				"VIS 1 1 1",
				"ARM 0",
				...points.map(
					({ time, value, curve }) =>
						`PT ${decimal(time)} ${decimal(value * sign)} ${SHAPES[curve] ?? 0}`
				),
				">"
			]
		: []

function item(clip: ArrangementClip, arrangement: AudioArrangement, fileName?: string): string[] {
	const media = arrangement.media[clip.media]
	// Clips can start before bar one, but a REAPER item cannot
	const cut = Math.max(0, -clip.start),
		map = clipTimeMap(clip, arrangement)
	const total = map.at(-1)![1] / clip.duration
	// Where its speed changes, stretch markers hold it in place
	const steady = map.every(([x, y]) => Math.abs(y - x * total) < 1e-6)
	const rate = steady ? total : 1,
		skipped = along(map, cut)
	const markers = steady
		? []
		: [
				[cut, skipped],
				...map.filter(([x]) => x > cut + 1e-9)
			].map(([x, y]) => `${decimal(x - cut)} ${decimal(clip.offset + y)}`)
	const kind = KINDS[media.name.split(".").pop()!.toLowerCase()] ?? "WAVE"
	// A file found under another name has moved, so go by its new name alone
	const moved = fileName !== undefined && fileName.toLowerCase() !== media.name.toLowerCase()
	const source = [`<SOURCE ${kind}`, `FILE ${quoteReaper(moved ? fileName : media.path)}`, ">"]
	return [
		"<ITEM",
		`POSITION ${decimal(clip.start + cut)}`,
		`LENGTH ${decimal(clip.duration - cut)}`,
		`LOOP ${media.type === "loop" ? 1 : 0}`,
		`FADEIN ${fade(Math.max(0, clip.fadeIn - cut), FADES_IN[clip.curveIn])}`,
		`FADEOUT ${fade(clip.fadeOut, FADES_OUT[clip.curveOut])}`,
		"MUTE 0",
		// Loops stretch with the tempo and one-shots only move with it
		`BEAT ${media.type === "oneshot" ? 2 : 1}`,
		`NAME ${quoteReaper(media.name)}`,
		`VOLPAN ${decimal(Math.abs(clip.gain))} 0 ${clip.gain < 0 ? -1 : 1} -1`,
		`SOFFS ${decimal(clip.offset + skipped)}`,
		`PLAYRATE ${decimal(rate)} ${clip.varispeed ? 0 : 1} ${decimal(clip.pitch)} -1 0 0.0025`,
		...(markers.length ? [`SM ${markers.join(" + ")}`] : []),
		...(clip.reversed
			? [
					"<SOURCE SECTION",
					`LENGTH ${decimal(media.duration || clip.duration)}`,
					// The whole file, whatever its length, backwards
					"MODE 3",
					"STARTPOS 0",
					"OVERLAP 0.01",
					...source,
					">"
				]
			: source),
		">"
	]
}

/** REAPER project whose items play the arrangement's own audio files, which are not included.
 *
 * Pass the files found for its media, as importAcidFile returns them, to point at any that were
 * renamed.
 */
export function createReaperFromArrangement(
	arrangement: AudioArrangement,
	files: (Pick<File, "name"> | undefined)[] = []
): string {
	const { meter, tempos } = arrangement
	const lines = [
		"<REAPER_PROJECT 0.1 7.0 1",
		`TITLE ${quoteReaper(arrangement.title)}`,
		`AUTHOR ${quoteReaper(arrangement.artist)}`,
		"TIMELOCKMODE 1",
		"ITEMMIX 1",
		`TEMPO ${decimal(tempos[0].bpm)} ${meter.numerator} ${meter.denominator}`
	]
	for (const [index, { name, start, end }] of arrangement.sections.entries()) {
		lines.push(
			`MARKER ${index + 1} ${decimal(start)} ${quoteReaper(name)} ${end === null ? 0 : 1}`
		)
		if (end !== null) {
			lines.push(`MARKER ${index + 1} ${decimal(end)} "" 1`)
		}
	}
	lines.push("<TEMPOENVEX", "ACT 1 -1", "VIS 1 0 0")
	for (const [index, tempo] of tempos.entries()) {
		const signature = index ? "" : ` ${meter.numerator + meter.denominator * 65536} 0 1`
		lines.push(`PT ${decimal(tempo.time)} ${decimal(tempo.bpm)} 1${signature}`)
	}
	lines.push(">")
	for (const [index, track] of arrangement.tracks.entries()) {
		const { group } = track
		if (group && group !== arrangement.tracks[index - 1]?.group) {
			lines.push("<TRACK", `NAME ${quoteReaper(group)}`, "ISBUS 1 1", "MAINSEND 1", ">")
		}
		const closes = group && group !== arrangement.tracks[index + 1]?.group
		lines.push(
			"<TRACK",
			`NAME ${quoteReaper(track.name)}`,
			`ISBUS ${closes ? "2 -1" : "0 0"}`,
			`VOLPAN ${decimal(track.volume)} ${decimal(track.pan)} 1 -1`,
			`MUTESOLO ${track.mute ? 1 : 0} ${track.solo ? 1 : 0} 0`,
			"MAINSEND 1",
			...envelope("VOLENV2", track.volumeEnvelope),
			// This runs the other way to the track's pan
			...envelope("PANENV2", track.panEnvelope, -1)
		)
		for (const clip of track.clips) {
			if (clip.start + clip.duration > 0) {
				lines.push(...item(clip, arrangement, files[clip.media]?.name))
			}
		}
		lines.push(">")
	}
	lines.push(">", "")
	return lines.join("\n")
}
