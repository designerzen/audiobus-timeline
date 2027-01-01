/** The panel for a timeline device: its parts, and what joins them.
 *
 * Each part listens to the models it shows, which are in the context, and changes the project only
 * through its editing. None of them knows of the others.
 */
import { insertClips } from "../editing/clips.ts"
import { crossfade } from "../editing/crossfades.ts"
import { addTrack } from "../editing/tracks.ts"
import { EVENT_STATUS, type OutputTimeline } from "../output-timeline.ts"
import { EVENT_ENDED, EVENT_PLAYING } from "../player.ts"
import { EVENT_ARRANGEMENT, EVENT_AUDIO, isAudioFile, TIMELINE_ACCEPT } from "../timeline.ts"
import { count, TimelineCommands } from "./commands.ts"
import { TimelineContext } from "./context.ts"
import { droppedFiles } from "./files.ts"
import { createFilePicker, installStyle, make } from "./gadgets.ts"
import { EVENT_DRAG_LEAVE, EVENT_DRAG_OVER, EVENT_DROP } from "./gui-events.ts"
import { Meters } from "./meters.ts"
import { createHeads } from "./panels/heads.ts"
import { createHelp } from "./panels/help.ts"
import { createInspector } from "./panels/inspector.ts"
import { createLanes } from "./panels/lanes.ts"
import { createMixer } from "./panels/mixer.ts"
import { createOverview } from "./panels/overview.ts"
import { createAbout, createNotes, createProjectBar } from "./panels/project.ts"
import { createTools } from "./panels/tools.ts"
import { createTransport } from "./panels/transport.ts"
import type { Palette } from "./render/scene.ts"
import { STYLE } from "./style.ts"

export function createTimelineGui(device: OutputTimeline): {
	element: HTMLElement
	close(): void
} {
	installStyle("audiobus-timeline-style", STYLE)
	const control = new AbortController(),
		{ signal } = control
	const status = make("p", "at-status")
	status.setAttribute("role", "status")
	const say = (message: string) => {
		status.textContent = message
	}
	const report = (error: unknown) => say(error instanceof Error ? error.message : String(error))

	const context = new TimelineContext(device, signal, say)
	const { timeline, editing, range } = context
	const commands = new TimelineCommands(context),
		meters = new Meters(context)

	// Shows nothing. A canvas cannot use variables, so the accent is read from this.
	const swatch = make("span", "at-swatch")
	/** The host's colours, which can change with its theme */
	const palette = (): Palette => {
		const { color, fontFamily } = getComputedStyle(element)
		const style = getComputedStyle(lanes.element)
		return {
			ink: color,
			line: style.borderBlockStartColor,
			surface: style.backgroundColor,
			accent: getComputedStyle(swatch).backgroundColor,
			font: `11px ${fontFamily || "sans-serif"}`
		}
	}

	const transport = createTransport(context),
		overview = createOverview(context, palette),
		heads = createHeads(context, meters),
		lanes = createLanes(context, commands, heads, palette)
	const [title, about] = createAbout(context)
	const body = make(
		"div",
		"at-stack",
		transport.element,
		createTools(context, commands, lanes.redraw),
		overview.element,
		lanes.element,
		createInspector(context, commands),
		createMixer(context, meters),
		createNotes(context),
		createHelp(),
		createProjectBar(context)
	)
	const picker = createFilePicker("Open project or audio…", TIMELINE_ACCEPT, open)
	const element = make(
		"div",
		"nodrag nopan nowheel audiobus-timeline",
		swatch,
		make("div", "at-stack", make("div", "at-bar", picker, title), about, status, body)
	)
	// Hosts leave drops to a panel that lists their endings. A folder has none, so take them all.
	element.dataset.fileDrop = ""

	function open(files: readonly File[]): void {
		if (files.length) {
			say(`Reading ${count(files.length, "file")}…`)
			device.open(files).catch(report)
		}
	}
	/** Put audio where it was dropped, one file after another, or on a new track below the rest */
	async function insert(
		files: readonly File[],
		{ time, track }: { time: number; track?: number }
	): Promise<void> {
		say(`Reading ${count(files.length, "file")}…`)
		const made: Parameters<typeof insertClips>[1][number][] = []
		let start = time
		const project = timeline.source
		for (const file of files) {
			const media = await timeline.adopt(file)
			const { duration } = timeline.project!.media[media]
			const clip = {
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
				curveOut: 1
			}
			made.push({ clip, track: 0 })
			start += duration
		}
		const { arrangement } = context
		if (!arrangement || timeline.source !== project) {
			return
		}
		const held = track === undefined ? undefined : arrangement.tracks[track]
		const own = held !== undefined && !held.recording
		const last = arrangement.tracks.length
		const name = files[0].name.replace(/\.\w+$/, "")
		const base = own ? arrangement : addTrack(arrangement, last - 1, name).arrangement
		const edit = insertClips(
			base,
			made.map(({ clip }) => ({ clip, track: own ? track! : last }))
		)
		editing.run("Add audio", editing.crossfades ? crossfade(edit) : edit)
		say(`Added ${count(files.length, "file")}`)
		void timeline.loadPeaks()
	}

	// Playing

	let running = 0
	function animate(): void {
		running = 0
		const { playing } = timeline
		if (signal.aborted) {
			return
		}
		if (playing) {
			range.reveal(context.time)
			transport.describe()
			overview.describe()
			lanes.redraw()
			overview.redraw()
		}
		if (meters.draw() || playing) {
			running = requestAnimationFrame(animate)
		}
	}
	context.on(timeline, [EVENT_PLAYING, EVENT_ENDED], () => {
		running ||= requestAnimationFrame(animate)
	})

	// The project

	let shown: unknown
	function show(): void {
		const { source } = timeline
		body.hidden = !source
		if (source && source !== shown) {
			range.fit()
			void timeline.loadPeaks()
		}
		shown = source
	}
	context.on(timeline, [EVENT_ARRANGEMENT], show)
	context.on(timeline, [EVENT_AUDIO], () => void timeline.loadPeaks())
	context.on(device, [EVENT_STATUS], () => say(device.status))

	// Dropped files

	const holdsFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files")
	element.addEventListener(
		EVENT_DRAG_OVER,
		(event) => {
			if (holdsFiles(event)) {
				event.preventDefault()
				element.dataset.dragging = ""
			}
		},
		{ signal }
	)
	element.addEventListener(
		EVENT_DRAG_LEAVE,
		(event) => {
			if (!element.contains(event.relatedTarget as Node | null)) {
				delete element.dataset.dragging
			}
		},
		{ signal }
	)
	element.addEventListener(
		EVENT_DROP,
		(event) => {
			delete element.dataset.dragging
			if (!holdsFiles(event)) {
				return
			}
			event.preventDefault()
			event.stopPropagation()
			const place = lanes.locate(event)
			droppedFiles(event.dataTransfer!)
				.then((files) => {
					// Audio dropped on the lanes goes there, unless the project is waiting for some
					const adds = place && !timeline.missing.length && files.every(isAudioFile)
					return adds && files.length ? insert(files, place) : open(files)
				})
				.catch(report)
		},
		{ signal }
	)
	say(device.status)
	show()
	return {
		element,
		close() {
			control.abort()
			cancelAnimationFrame(running)
		}
	}
}
