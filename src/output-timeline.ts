/** Plays an arrangement as an Audiobus output, in time with its transport.
 *
 * The parts of Audiobus's output contract used here are described rather than imported, so the
 * package also works on its own.
 */
import { canRetempo, type AudioArrangement } from "./arrangement.ts"
import type { DecodeAudio } from "./audio.ts"
import { beatsAt, EVENT_PLAYING, secondsAt } from "./player.ts"
import { deleteProject, projectId, readProject, saveProject } from "./store.ts"
import { Timeline, type TrackLevels } from "./timeline.ts"

export const EVENT_CONFIGURATION_CHANGED = "configurationChanged"
/** What it says about itself has changed */
export const EVENT_STATUS = "status"

/** One sixteenth note of a transport, as Audiobus sends them */
export interface TransportTick {
	/** Sixteenths since the transport started */
	step: number
	bpm: number
	/** When it sounds, on the audio context's clock */
	triggerAt: number
	stepDuration: number
}

/** What a host saves. The project and its audio are too large for that, so they are kept in the
 * browser under an ID. Null rather than undefined where there is none, as hosts drop undefined and
 * would bring back what they saved before.
 */
export interface TimelineSettings {
	project?: string | null
	title?: string | null
	levels?: TrackLevels[] | null
	heard?: AudioArrangement["heard"] | null
	/** Keep to the transport's tempo rather than the project's own */
	follow?: boolean
	/** Quarter note to play from when the transport starts */
	start?: number | null
	/** Quarter notes to repeat between */
	loop?: [number, number] | null
}
export interface OutputTimelineOptions extends TimelineSettings {
	audioContext: AudioContext
	mixer?: AudioNode
	getBpm?(): number
	decode?: DecodeAudio
	/** Set false to keep nothing in the browser */
	keep?: boolean
	[option: string]: unknown
}

/** Tempos closer than this are the same, as a clock from elsewhere is never quite steady */
const SAME_TEMPO = 0.002
/** Sixteenths in the bars a newly opened project waits for */
const BAR_TICKS = 16
/** Sixteenths a new tempo must hold before the audio is made again for it */
const STEADY_TICKS = 4
/** Seconds out of time before it is put right */
const DRIFT = 0.03

/** Milliseconds after the last of several edits to save them */
const SAVE_AFTER = 600
/** Seconds ahead to change what is playing to an edited version */
const CHANGE_AHEAD = 0.1

const range = (value: unknown): [number, number] | null =>
	Array.isArray(value) &&
	value.length === 2 &&
	value.every(Number.isFinite) &&
	value[0] < value[1]
		? [value[0], value[1]]
		: null

export class OutputTimeline extends EventTarget {
	readonly uuid = `Output-Timeline-${crypto.randomUUID()}`
	readonly name = "Timeline"
	readonly description =
		"Play ACID and REAPER projects and DJ mixes as an arrangement of audio clips"
	readonly isHidden = false
	readonly requiresConnectionControl = false
	readonly configurationAffectsNoteRouting = false
	readonly options: OutputTimelineOptions
	readonly output: GainNode
	readonly timeline: Timeline
	/** What happened last, for people */
	status = ""
	private destination: AudioNode
	private connected = true
	private destroyed = false
	private tick?: TransportTick
	/** The transport step and quarter note that go together, once moved by hand. It outlasts a stop,
	 * as a transport may carry on counting from where it stopped.
	 */
	private anchor?: { step: number; beats: number; time?: number }
	/** The transport is to play from the chosen place, whatever step it has reached: at once, or for
	 * a project opened while it runs, from the next bar
	 */
	private cued?: "now" | "bar"
	/** Paused by hand while the transport runs */
	private held = false
	private rising = { bpm: 0, ticks: 0 }
	private late = 0
	/** The tempo last asked for, which may still be being made */
	private asked = 0
	private request = 0
	private restoring?: Promise<void>
	private gui?: HTMLElement
	private closeGui?: () => void
	private saving?: ReturnType<typeof setTimeout>

	constructor(options: OutputTimelineOptions) {
		super()
		if (!options?.audioContext) {
			throw new Error("Timeline requires an audio context")
		}
		const { audioContext, mixer, decode } = options
		this.options = { ...options, loop: range(options.loop) }
		this.destination = mixer ?? audioContext.destination
		this.output = audioContext.createGain()
		this.output.connect(this.destination)
		this.timeline = new Timeline({ context: audioContext, destination: this.output, decode })
		if (options.project) {
			this.restoring = this.restore(options.project)
		}
	}
	get isConnected(): boolean {
		return this.connected
	}
	hasAudioOutput(): boolean {
		return true
	}
	hasMidiOutput(): boolean {
		return false
	}
	noteOn(): void {}
	noteOff(): void {}
	/** Settles once a saved project is back, or has been found to be gone */
	async ready(): Promise<void> {
		await this.restoring
	}
	private say(status: string): void {
		this.status = status
		this.dispatchEvent(new Event(EVENT_STATUS))
	}
	private problem = (error: unknown): void => {
		this.say(error instanceof Error ? error.message : String(error))
	}

	// Projects

	private async restore(id: string): Promise<void> {
		const request = ++this.request
		this.say(`Opening ${this.options.title ?? "the project"}…`)
		const saved = await readProject(id).catch(() => undefined)
		if (request !== this.request || this.destroyed) {
			return
		}
		if (!saved) {
			this.say(
				`${this.options.title ?? "This project"} is not in this browser. Open its file again to play it.`
			)
			return
		}
		this.show(saved.arrangement, saved.audio, saved.source)
	}
	private show(
		arrangement: AudioArrangement,
		audio: Parameters<Timeline["load"]>[1],
		source?: AudioArrangement
	): void {
		const { levels, start, loop, heard } = this.options
		const { timeline } = this
		timeline.load(arrangement, audio, { levels, heard, source })
		if (Number.isFinite(start)) {
			timeline.cue(secondsAt(arrangement, start!))
		}
		timeline.loop = range(loop)
		this.opened()
	}
	private opened(): void {
		const { missing, project } = this.timeline
		this.tick = this.anchor = undefined
		this.held = false
		this.timeline.player.warm(this.timeline.time, this.at(this.options.getBpm?.() || undefined))
		const lost = missing.length
		this.say(
			lost
				? `${project!.title}: add ${lost} missing audio file${lost === 1 ? "" : "s"}`
				: `${project!.title} is ready`
		)
	}
	/** Open an ACID project, mix or recording, or give the open one the audio it lacks */
	async open(files: readonly File[]): Promise<void> {
		await this.restoring
		const request = ++this.request
		const { timeline, options } = this
		const { opened, found } = await timeline.open(files)
		if (request !== this.request || this.destroyed) {
			return
		}
		if (opened) {
			const { project } = timeline
			const id = await projectId(project!)
			// Opening its file again, as to add audio, does not throw away edits made here
			const saved =
				options.keep === false ? undefined : await readProject(id).catch(() => undefined)
			if (request !== this.request || this.destroyed) {
				return
			}
			const edited = saved?.source && saved
			// The same project again, as when its saved copy was lost, keeps its settings
			const same = id === options.project
			options.project = id
			options.title = project!.title
			options.follow = same
				? options.follow
				: canRetempo(project!) && project!.tempos.length === 1
			if (same || edited) {
				if (!same) {
					Object.assign(options, { levels: null, heard: null, start: 0, loop: null })
				}
				const audio = edited
					? edited.audio.map((held, index) => timeline.audio[index] ?? held)
					: timeline.audio
				this.show(edited?.arrangement ?? project!, audio, edited?.source)
			} else {
				options.start = 0
				this.opened()
			}
			this.cued = "bar"
			this.commit()
		} else {
			this.say(
				found
					? `Found ${found} audio file${found === 1 ? "" : "s"}, ${timeline.missing.length} still missing`
					: "None of those files are missing from this project"
			)
		}
		if ((opened || found) && options.keep !== false) {
			await this.save()
		}
	}
	private async save(): Promise<void> {
		clearTimeout(this.saving)
		this.saving = undefined
		const { options, timeline } = this
		const { project, source, edited, audio } = timeline
		if (!project || !options.project || options.keep === false) {
			return
		}
		await saveProject(options.project, project, audio, edited ? source : undefined).catch(
			(error) =>
				this.say(
					`${options.title} will play until this page closes, but could not be kept: ${error.message}`
				)
		)
	}
	/** The project was edited: play it as it is now, and keep it */
	edited(): void {
		const { timeline } = this
		timeline.change(timeline.project!)
		if (!this.held && this.tick) {
			this.go(this.tick)
		} else if (!this.held && timeline.playing) {
			const when = this.options.audioContext.currentTime + CHANGE_AHEAD
			const from = timeline.player.timeAt(when) ?? timeline.time
			timeline.play(from, { when }).catch(this.problem)
		}
		clearTimeout(this.saving)
		this.saving = setTimeout(() => void this.save(), SAVE_AFTER)
	}
	/** Close the project and delete the browser's copy of it. The files it came from are not touched. */
	async forget(): Promise<void> {
		const { project, keep } = this.options
		++this.request
		clearTimeout(this.saving)
		this.saving = undefined
		this.timeline.unload()
		this.tick = this.anchor = undefined
		Object.assign(this.options, {
			project: null,
			title: null,
			levels: null,
			heard: null,
			start: null,
			loop: null
		})
		this.commit()
		this.say("")
		if (project && keep !== false) {
			await deleteProject(project)
		}
	}
	/** Note the current settings in `options`, and tell the host to save them */
	commit(): void {
		const { timeline, options } = this
		if (timeline.project) {
			options.levels = timeline.levels
			options.heard = timeline.heard ?? null
			options.loop = timeline.loop
		}
		this.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
	}

	// Transport

	/** Whether a transport is running it */
	get running(): boolean {
		return this.tick !== undefined
	}
	get canFollow(): boolean {
		return !!this.timeline.project && canRetempo(this.timeline.project)
	}
	/** Whether it keeps to the transport's tempo */
	get follow(): boolean {
		return this.canFollow && this.options.follow !== false
	}
	set follow(follow: boolean) {
		this.mark()
		this.options.follow = follow
		this.commit()
		this.replay()
	}
	onClockTick(tick: Readonly<TransportTick>): void {
		const { timeline } = this
		if (
			!this.connected ||
			this.destroyed ||
			!timeline.project ||
			!(tick.bpm > 0 && tick.stepDuration > 0) ||
			!Number.isFinite(tick.triggerAt)
		) {
			return
		}
		const last = this.tick
		const jumped = !last || tick.step !== last.step + 1
		this.tick = tick
		if (this.held) {
			return
		}
		if (this.cued) {
			if (this.cued === "now" || tick.step % BAR_TICKS === 0) {
				this.go(tick)
			}
			return
		}
		if (jumped) {
			// Back before the place it was moved from, so the move no longer counts
			if (this.anchor && tick.step < this.anchor.step) {
				this.anchor = undefined
			}
			this.go(tick)
			return
		}
		if (!this.follow) {
			return
		}
		const bpm = timeline.arrangement!.tempos[0].bpm
		if (timeline.arrangement!.tempos.length > 1 || !this.same(bpm, tick.bpm)) {
			if (timeline.player.preparing && this.same(this.asked, tick.bpm)) {
				return
			}
			const { rising } = this
			rising.ticks = this.same(rising.bpm, tick.bpm) ? rising.ticks + 1 : 1
			rising.bpm = tick.bpm
			// The old tempo plays on until the new one is ready
			if (rising.ticks === STEADY_TICKS) {
				this.go(tick)
			}
			return
		}
		this.rising.ticks = 0
		const time = timeline.player.preparing ? undefined : timeline.player.timeAt(tick.triggerAt)
		if (time === undefined) {
			return
		}
		const region = timeline.player.region()
		let away = Math.abs(timeline.player.fold(this.place(tick)) - time)
		if (region) {
			away = Math.min(away, Math.abs(region[1] - region[0] - away))
		}
		this.late = away > DRIFT ? this.late + 1 : 0
		if (this.late > 1) {
			this.go(tick)
		}
	}
	private same(a: number, b: number): boolean {
		return Math.abs(a / b - 1) < SAME_TEMPO
	}
	/** The arrangement at the tempo it should play */
	private at(bpm?: number): AudioArrangement {
		return this.timeline.at(this.follow ? bpm : undefined)!
	}
	/** Seconds into an arrangement that a tick falls at, before any repeats */
	private place(tick: Readonly<TransportTick>, arrangement = this.timeline.arrangement!): number {
		const { step, beats, time } = this.anchor ?? {
			step: 0,
			beats: this.options.start ?? 0,
			time: undefined
		}
		return this.follow
			? secondsAt(arrangement, beats + (tick.step - step) / 4)
			: (time ?? secondsAt(arrangement, beats)) + (tick.step - step) * tick.stepDuration
	}
	/** Play from where a tick falls */
	private go(tick: Readonly<TransportTick>): void {
		this.late = this.rising.ticks = 0
		this.asked = tick.bpm
		if (this.cued) {
			this.anchor = { step: tick.step, beats: this.options.start ?? 0 }
			this.cued = undefined
		}
		const { timeline } = this
		const now = timeline.arrangement!
		const arrangement =
			this.follow && now.tempos.length === 1 && this.same(now.tempos[0].bpm, tick.bpm)
				? now
				: this.at(tick.bpm)
		const from = this.place(tick, arrangement)
		if (timeline.player.fold(from, arrangement) >= arrangement.duration) {
			timeline.player.stop()
			return
		}
		timeline.play(from, { when: tick.triggerAt, arrangement }).catch(this.problem)
	}
	/** Tie the transport to what is heard now, so a change of settings carries on from there */
	private mark(): void {
		const { tick, timeline } = this
		const time = tick && timeline.player.timeAt(tick.triggerAt)
		if (tick && time !== undefined && !this.held) {
			this.anchor = { step: tick.step, beats: beatsAt(timeline.arrangement!, time), time }
		}
	}
	private replay(): void {
		if (this.held || !this.timeline.project) {
			return
		}
		if (this.tick) {
			this.go(this.tick)
		} else if (this.timeline.playing) {
			this.preview()
		}
	}
	/** Play without the transport, from where it is */
	private preview(): void {
		const { timeline } = this
		const { beats } = timeline
		const arrangement = this.at(this.options.getBpm?.() || undefined)
		const from = secondsAt(arrangement, beats)
		const past = from >= arrangement.duration - 0.05
		timeline.play(past ? 0 : from, { arrangement }).catch(this.problem)
	}
	/** Play or pause. While the transport runs, playing again joins back in time with it. */
	toggle(): void {
		const { timeline } = this
		if (!timeline.project) {
			return
		}
		if (this.tick) {
			this.held = timeline.playing
			if (this.held) {
				timeline.player.stop()
			} else {
				this.go(this.tick)
			}
			timeline.dispatchEvent(new Event(EVENT_PLAYING))
		} else if (timeline.playing) {
			timeline.pause()
			this.options.start = timeline.beats
			this.cued = "now"
			this.commit()
		} else {
			this.preview()
		}
	}
	/** Go to a time in seconds, which is also where the transport will next start from */
	seek(time: number): void {
		const { timeline } = this
		if (!timeline.arrangement) {
			return
		}
		const to = Math.min(timeline.arrangement.duration, Math.max(0, time))
		const beats = beatsAt(timeline.arrangement, to)
		timeline.cue(to)
		this.options.start = beats
		this.cued = this.tick ? undefined : "now"
		if (this.tick) {
			this.anchor = { step: this.tick.step, beats, time: to }
			if (!this.held) {
				this.go(this.tick)
			}
		} else if (timeline.playing) {
			timeline.play(to).catch(this.problem)
		}
		this.commit()
	}
	/** Repeat the section being heard, or stop repeating */
	repeat(on: boolean): void {
		const { timeline } = this
		if (!timeline.arrangement) {
			return
		}
		this.mark()
		timeline.loop = on ? timeline.sectionAt(timeline.time) : null
		this.commit()
		this.replay()
	}
	/** Repeat between two quarter notes, or stop repeating */
	repeatBeats(loop: [number, number] | null): void {
		if (this.timeline.arrangement) {
			this.mark()
			this.timeline.loop = range(loop)
			this.commit()
			this.replay()
		}
	}
	stopClock(): void {
		const { timeline } = this
		if (this.tick && timeline.playing) {
			// Shows where a transport that carries on counting will carry on from
			timeline.cue(timeline.time)
		}
		this.tick = undefined
		this.held = false
		timeline.player.stop()
	}
	allNotesOff(): void {
		this.stopClock()
	}
	sendCommand(command: { type?: unknown }): void {
		if (command.type === "midiStop" || command.type === "playbackStop") {
			this.stopClock()
		}
	}

	// Life

	async connect(): Promise<void> {
		if (this.destroyed) {
			return
		}
		await this.options.audioContext.resume()
		if (!this.connected && !this.destroyed) {
			this.output.connect(this.destination)
			this.connected = true
		}
	}
	async disconnect(): Promise<void> {
		this.stopClock()
		this.output.disconnect()
		this.connected = false
	}
	async createGui(): Promise<HTMLElement> {
		if (!this.gui) {
			const { createTimelineGui } = await import("./gui/timeline-gui.ts")
			const { element, close } = createTimelineGui(this)
			this.gui = element
			this.closeGui = close
		}
		return this.gui
	}
	async destroyGui(): Promise<void> {
		this.closeGui?.()
		this.gui?.remove()
		this.gui = this.closeGui = undefined
	}
	async destroy(): Promise<void> {
		this.destroyed = true
		++this.request
		if (this.saving) {
			void this.save()
		}
		await this.destroyGui()
		this.timeline.unload()
		await this.disconnect()
	}
}
export default OutputTimeline
