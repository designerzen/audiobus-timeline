import {
	canRetempo,
	matchMedia,
	retempo,
	tempoMap,
	type ArrangementTrack,
	type AudioArrangement
} from "./arrangement.ts"
import { decodeArrangementAudio, type ArrangementAudio, type DecodeAudio } from "./audio.ts"
import { exportArrangement, type ArrangementExport, type ExportedArrangement } from "./export.ts"
import {
	arrangementFromAudio,
	detectArrangementFile,
	importArrangement,
	isArrangementFile
} from "./import.ts"
import {
	ArrangementPlayer,
	beatsAt,
	EVENT_ENDED,
	EVENT_PLAYING,
	EVENT_PROBLEM,
	secondsAt
} from "./player.ts"
import type { Peaks } from "./sounds.ts"

/** Another arrangement, or none, or the same one at another tempo */
export const EVENT_ARRANGEMENT = "arrangement"
/** Track levels, or which tracks are heard */
export const EVENT_LEVELS = "levels"
/** Audio arrived, or was found not to play */
export const EVENT_AUDIO = "audio"
/** A waveform is ready */
export const EVENT_PEAKS = "peaks"
/** The place to play from, or the loop */
export const EVENT_POSITION = "position"

export type TrackLevels = Pick<ArrangementTrack, "volume" | "pan" | "mute" | "solo">
const levelsOf = ({ volume, pan, mute, solo }: ArrangementTrack): TrackLevels => ({
	volume,
	pan,
	mute,
	solo
})

const AUDIO_NAME = /\.(wav|w64|aiff?|mp3|ogg|flac|wma|m4a|mp4|aac|webm|opus|wv)$/i
export const isAudioFile = (file: Pick<File, "name" | "type">) =>
	file.type.startsWith("audio/") || AUDIO_NAME.test(file.name)
export const TIMELINE_ACCEPT =
	".acd,.acd-zip,.acd-bak,.rpp,.rpp-bak,.awmix,.zip,audio/*,.wav,.w64,.aif,.aiff,.mp3,.ogg,.flac,.wma,.m4a,.opus"

export interface TimelineOptions {
	context: AudioContext
	destination: AudioNode
	decode?: DecodeAudio
}

/** An arrangement with its audio, place, loop, tempo and levels: everything but the interface */
export class Timeline extends EventTarget {
	readonly player: ArrangementPlayer
	/** The project at its own tempo */
	project?: AudioArrangement
	/** What is played and drawn: the project, or the project at another tempo */
	arrangement?: AudioArrangement
	audio: (ArrangementAudio | undefined)[] = []
	readonly peaks = new Map<number, Peaks>()
	/** Media that would not play, and why */
	readonly failed = new Map<number, string>()
	/** Quarter notes from bar one, for when nothing is playing */
	private place = 0
	private original: TrackLevels[] = []
	private readonly context: AudioContext
	private readonly decode?: DecodeAudio

	constructor({ context, destination, decode }: TimelineOptions) {
		super()
		this.context = context
		this.decode = decode
		this.player = new ArrangementPlayer({
			context,
			destination,
			decode,
			onPeaks: (media, peaks) => {
				this.peaks.set(media, peaks)
				this.tell(EVENT_PEAKS)
			}
		})
		this.player.addEventListener(EVENT_PLAYING, () => this.tell(EVENT_PLAYING))
		this.player.addEventListener(EVENT_ENDED, () => this.tell(EVENT_ENDED))
		this.player.addEventListener(EVENT_PROBLEM, (event) => {
			const { media, error } = (event as CustomEvent<{ media: number; error: unknown }>)
				.detail
			if (!this.failed.has(media)) {
				this.failed.set(media, error instanceof Error ? error.message : String(error))
				this.tell(EVENT_AUDIO)
			}
		})
	}
	private tell(type: string): void {
		this.dispatchEvent(new Event(type))
	}

	load(project: AudioArrangement, audio: (ArrangementAudio | undefined)[]): void {
		this.project = this.arrangement = project
		this.audio = audio
		this.original = project.tracks.map(levelsOf)
		this.place = 0
		this.peaks.clear()
		this.failed.clear()
		this.player.loop = null
		this.player.load(project, audio)
		this.tell(EVENT_ARRANGEMENT)
	}
	unload(): void {
		this.player.unload()
		this.project = this.arrangement = undefined
		this.audio = []
		this.peaks.clear()
		this.failed.clear()
		this.tell(EVENT_ARRANGEMENT)
	}
	/** Open a project or mix, or give the open one audio it lacks. Resolves to what happened. */
	async open(files: readonly File[]): Promise<{ opened: boolean; found: number }> {
		const projects: File[] = []
		for (const file of files) {
			if (isArrangementFile(file) || (await detectArrangementFile(file).catch(() => null))) {
				projects.push(file)
			}
		}
		// A backup is only wanted when its project is not here
		projects.sort((a, b) => Number(/-bak$/i.test(a.name)) - Number(/-bak$/i.test(b.name)))
		const [project] = projects
		const audio = files.filter((file) => !projects.includes(file) && isAudioFile(file))
		if (project) {
			const { arrangement, files: held } = await importArrangement(project, audio)
			this.load(arrangement, held)
			return { opened: true, found: held.filter(Boolean).length }
		}
		if (this.project && this.missing.length) {
			return { opened: false, found: this.supply(audio) }
		}
		if (!audio.length) {
			throw new Error("There is no ACID or REAPER project, mix or audio there")
		}
		const { sampleRate } = this.context
		const { duration } = await decodeArrangementAudio(audio[0], sampleRate, this.decode)
		const made = arrangementFromAudio(audio[0], duration)
		this.load(made.arrangement, made.files)
		return { opened: true, found: 1 }
	}
	/** Media with no file, or one that would not play */
	get missing(): number[] {
		return (this.project?.media ?? [])
			.map((_, index) => index)
			.filter((index) => !this.has(index))
	}
	has(media: number): boolean {
		return this.audio[media] !== undefined && !this.failed.has(media)
	}
	/** Pair files with missing media by name. Returns how many paired. */
	supply(files: readonly File[]): number {
		if (!this.project) {
			return 0
		}
		const { missing } = this
		const matches = matchMedia(
			missing.map((index) => this.project!.media[index]),
			[...files]
		)
		const found: number[] = []
		for (const [i, file] of matches.entries()) {
			if (file) {
				const index = missing[i]
				this.audio[index] = file
				this.failed.delete(index)
				this.peaks.delete(index)
				found.push(index)
			}
		}
		if (found.length) {
			this.player.refresh(found)
			this.tell(EVENT_AUDIO)
		}
		return found.length
	}
	/** Decode each file once for its waveform. Stops when another arrangement is loaded. */
	async loadPeaks(): Promise<void> {
		const { sounds } = this.player
		for (const media of this.project?.media.keys() ?? []) {
			if (!sounds || this.player.sounds !== sounds) {
				return
			}
			if (this.has(media) && !this.peaks.has(media)) {
				try {
					await sounds.file(media)
				} catch (error) {
					if (this.player.sounds === sounds) {
						this.failed.set(
							media,
							error instanceof Error ? error.message : String(error)
						)
						this.tell(EVENT_AUDIO)
					}
				}
			}
		}
	}

	// Place, tempo and loop

	get playing(): boolean {
		return this.player.playing
	}
	/** Seconds into the arrangement of what is heard, or of where it will play from */
	get time(): number {
		if (!this.arrangement) {
			return 0
		}
		return Math.min(
			this.player.time ?? secondsAt(this.arrangement, this.place),
			this.arrangement.duration
		)
	}
	/** Quarter notes from bar one, which hold at any tempo */
	get beats(): number {
		return this.arrangement ? beatsAt(this.arrangement, this.time) : 0
	}
	get bpm(): number | undefined {
		const { arrangement } = this
		return arrangement && tempoMap(arrangement.tempos, arrangement.ppq).bpm(this.time)
	}
	/** The project at a tempo, or at its own if that is not given or cannot be changed */
	at(bpm?: number): AudioArrangement | undefined {
		const { project, arrangement } = this
		if (!project || !bpm || !canRetempo(project)) {
			return project
		}
		if (arrangement !== project && arrangement?.bpm === bpm) {
			return arrangement
		}
		return retempo(project, bpm)
	}
	/** Play from a time in seconds, at the tempo of the arrangement given */
	async play(
		from = this.time,
		{
			when,
			arrangement = this.arrangement
		}: { when?: number; arrangement?: AudioArrangement } = {}
	): Promise<void> {
		if (!arrangement) {
			return
		}
		if (await this.player.start(from, { when, arrangement })) {
			this.use(arrangement)
		}
	}
	/** Take on a tempo without playing */
	use(arrangement: AudioArrangement | undefined): void {
		if (arrangement && arrangement !== this.arrangement) {
			const tracks = this.arrangement?.tracks
			this.arrangement = arrangement
			// Levels may have moved while its audio was being made
			for (const [index, track] of arrangement.tracks.entries()) {
				if (tracks?.[index]) {
					Object.assign(track, levelsOf(tracks[index]))
				}
			}
			this.player.mix(arrangement.tracks)
			this.tell(EVENT_ARRANGEMENT)
		}
	}
	pause(): void {
		this.place = this.beats
		this.player.stop()
		this.tell(EVENT_POSITION)
	}
	/** Set where to play from, in seconds, without starting */
	cue(time: number): void {
		if (this.arrangement) {
			const { duration } = this.arrangement
			this.place = beatsAt(this.arrangement, Math.min(duration, Math.max(0, time)))
			this.tell(EVENT_POSITION)
		}
	}
	async seek(time: number): Promise<void> {
		this.cue(time)
		if (this.playing && this.arrangement) {
			await this.play(secondsAt(this.arrangement, this.place))
		}
	}
	/** Quarter notes to repeat between */
	get loop(): [number, number] | null {
		return this.player.loop
	}
	set loop(loop: [number, number] | null) {
		this.player.loop = loop
		this.tell(EVENT_POSITION)
	}
	/** The section that a time falls in, as quarter notes, or else the whole arrangement */
	sectionAt(time: number): [number, number] {
		const { sections, duration } = this.arrangement!
		const index = sections.findIndex(({ start, end }, i) => {
			const stop = end ?? sections[i + 1]?.start ?? duration
			return time >= start - 0.01 && time < stop - 0.05
		})
		const section = sections[index]
		const range = section
			? [section.start, section.end ?? sections[index + 1]?.start ?? duration]
			: [0, duration]
		return range.map((seconds) => beatsAt(this.arrangement!, seconds)) as [number, number]
	}

	// Levels

	get levels(): TrackLevels[] {
		return this.project?.tracks.map(levelsOf) ?? []
	}
	setLevels(levels: readonly Partial<TrackLevels>[]): void {
		for (const arrangement of new Set([this.project, this.arrangement])) {
			for (const [index, track] of (arrangement?.tracks ?? []).entries()) {
				const { volume, pan, mute, solo } = { ...levelsOf(track), ...levels[index] }
				Object.assign(track, {
					volume: Number.isFinite(volume) ? Math.min(8, Math.max(0, volume)) : 1,
					pan: Number.isFinite(pan) ? Math.min(1, Math.max(-1, pan)) : 0,
					mute: !!mute,
					solo: !!solo
				})
			}
		}
		this.mixed()
	}
	setTrack(index: number, levels: Partial<TrackLevels>): void {
		// The tracks of a DJ set can only be changed in the version rebuilt from its records
		if (this.heard === "recording") {
			this.heard = "stems"
		}
		const all: Partial<TrackLevels>[] = []
		all[index] = levels
		this.setLevels(all)
	}
	resetLevels(): void {
		this.setLevels(this.original)
	}
	private mixed(): void {
		if (this.arrangement) {
			this.player.mix(this.arrangement.tracks)
		}
		this.tell(EVENT_LEVELS)
	}
	/** Whether a DJ set plays its exact recording or its rebuilt stems. Undefined for the rest. */
	get heard(): AudioArrangement["heard"] {
		return this.project?.tracks.some(({ recording }) => recording)
			? (this.project.heard ?? "stems")
			: undefined
	}
	set heard(heard: AudioArrangement["heard"]) {
		if (!this.arrangement || !heard || heard === this.heard) {
			return
		}
		for (const arrangement of new Set([this.project, this.arrangement])) {
			arrangement!.heard = heard
		}
		if (this.playing) {
			void this.play(this.time)
		}
		this.tell(EVENT_LEVELS)
	}

	export(
		format: ArrangementExport,
		say?: (progress: string) => void
	): Promise<ExportedArrangement> {
		if (!this.project || !this.arrangement) {
			return Promise.reject(new Error("There is nothing to export"))
		}
		const source = format === "awmix" ? this.project : this.arrangement
		return exportArrangement(format, source, this.audio, { decode: this.decode, say })
	}
}
