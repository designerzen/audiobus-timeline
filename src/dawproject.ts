import type { AudioArrangement } from "./arrangement.ts"

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }
const escape = (value: string) =>
	value
		// oxlint-disable-next-line no-control-regex -- XML forbids these, even escaped
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
		.replace(/[&<>"]/g, (character) => ENTITIES[character])
const decimal = (value: number) =>
	value
		.toFixed(9)
		.replace(/\.?0+$/, "")
		.replace(/^-0$/, "0")

/** DAWproject XML, for Bitwig Studio, Studio One and Cubase. See github.com/bitwig/dawproject.
 *
 * The arrangement must be plain: one tempo, and clips that each play their media once at its own
 * speed. `sampleRate` is that of its audio.
 */
export function createDawProject(
	arrangement: AudioArrangement,
	{ sampleRate, colors }: { sampleRate: number; colors: readonly string[] }
): string {
	const { bpm } = arrangement.tempos[0]
	const { numerator, denominator } = arrangement.meter
	const beats = (seconds: number) => decimal((seconds * bpm) / 60)
	const tracks = arrangement.tracks.map((track, i) => {
		const pan = decimal((track.pan + 1) / 2),
			volume = decimal(Math.min(2, track.volume))
		return (
			`<Track id="track${i}" name="${escape(track.name)}" color="${colors[i % colors.length]}" contentType="audio" loaded="true">` +
			`<Channel id="channel${i}" role="regular" audioChannels="2" destination="master" solo="${track.solo}">` +
			`<Mute id="mute${i}" name="Mute" value="${track.mute}"/>` +
			`<Pan id="pan${i}" name="Pan" unit="normalized" min="0" max="1" value="${pan}"/>` +
			`<Volume id="volume${i}" name="Volume" unit="linear" min="0" max="2" value="${volume}"/>` +
			"</Channel></Track>"
		)
	})
	const lanes = arrangement.tracks.map((track, i) => {
		const clips = track.clips.map((clip) => {
			const media = arrangement.media[clip.media]
			const seconds = decimal(clip.duration),
				length = beats(clip.duration)
			return (
				`<Clip name="${escape(media.name)}" time="${beats(clip.start)}" duration="${length}" contentTimeUnit="beats" playStart="0">` +
				'<Warps timeUnit="beats" contentTimeUnit="seconds">' +
				`<Audio algorithm="raw" channels="2" sampleRate="${sampleRate}" duration="${seconds}"><File path="${escape(media.path)}"/></Audio>` +
				`<Warp time="0" contentTime="0"/><Warp time="${length}" contentTime="${seconds}"/></Warps></Clip>`
			)
		})
		return `<Lanes track="track${i}"><Clips>${clips.join("")}</Clips></Lanes>`
	})
	const markers = arrangement.sections.map(
		({ name, start }) => `<Marker name="${escape(name)}" time="${beats(start)}"/>`
	)
	return `<?xml version="1.0" encoding="UTF-8"?>
<Project version="1.0"><Application name="Audiobus Timeline" version="1.0"/>
<Transport><Tempo id="tempo" name="Tempo" unit="bpm" min="20" max="999" value="${decimal(bpm)}"/><TimeSignature id="meter" numerator="${numerator}" denominator="${denominator}"/></Transport>
<Structure>${tracks.join("\n")}
<Track id="masterTrack" name="Master" contentType="audio" loaded="true"><Channel id="master" role="master" audioChannels="2" solo="false"/></Track></Structure>
<Arrangement id="arrangement"><Lanes timeUnit="beats">
${lanes.join("\n")}
</Lanes>${markers.length ? `<Markers timeUnit="beats">${markers.join("")}</Markers>` : ""}</Arrangement></Project>
`
}

export const createDawProjectMetadata = ({
	title,
	artist
}: Pick<AudioArrangement, "title" | "artist">) =>
	`<?xml version="1.0" encoding="UTF-8"?>\n<MetaData><Title>${escape(title)}</Title><Artist>${escape(artist)}</Artist></MetaData>\n`
