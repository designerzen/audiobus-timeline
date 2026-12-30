import { barsAndBeats, sounding } from "../arrangement.ts"
import { ARRANGEMENT_EXPORTS, type ArrangementExport } from "../export.ts"
import { clockTime } from "../clock-time.ts"
import { EVENT_STATUS, type OutputTimeline } from "../output-timeline.ts"
import { EVENT_ENDED, EVENT_PLAYING } from "../player.ts"
import {
	EVENT_ARRANGEMENT,
	EVENT_AUDIO,
	EVENT_LEVELS,
	EVENT_PEAKS,
	EVENT_POSITION,
	TIMELINE_ACCEPT
} from "../timeline.ts"
import { drawOverview, drawTimeline, overviewPeaks, TRACK_COLORS } from "../view.ts"
import { download, droppedFiles } from "./files.ts"
import {
	createButton,
	createFilePicker,
	createSelect,
	createSlider,
	createSwitch,
	createToggle,
	installStyle,
	make,
	type BooleanControl
} from "./gadgets.ts"
import {
	EVENT_CLICK,
	EVENT_DRAG_LEAVE,
	EVENT_DRAG_OVER,
	EVENT_DROP,
	EVENT_KEY_DOWN,
	EVENT_SCROLL,
	EVENT_WHEEL
} from "./gui-events.ts"
import { STYLE } from "./style.ts"

/** Decibels at which a fader is shut */
const SHUT = -60
const LOUDEST = 12
const toDecibels = (gain: number) =>
	Math.min(LOUDEST, gain > 0.001 ? Number((20 * Math.log10(gain)).toFixed(1)) : SHUT)
const fromDecibels = (level: number) => (level <= SHUT ? 0 : 10 ** (level / 20))
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`
/** Slices of the overview's waveform */
const SLICES = 600
/** Pixels a second */
const LARGEST_ZOOM = 400
const ZOOM_STEP = 1.6

/** The panel for a timeline device */
export function createTimelineGui(device: OutputTimeline): {
	element: HTMLElement
	close(): void
} {
	installStyle("audiobus-timeline-style", STYLE)
	const { timeline } = device
	const control = new AbortController(),
		{ signal } = control
	const title = make("h3", "at-title"),
		about = make("p", "at-about"),
		status = make("p", "at-status")
	status.setAttribute("role", "status")
	const report = (error: unknown) => {
		status.textContent = error instanceof Error ? error.message : String(error)
	}
	const open = (files: readonly File[]) => {
		if (files.length) {
			status.textContent = `Reading ${count(files.length, "file")}…`
			device.open(files).catch(report)
		}
	}
	const button = (label: string, run: () => void, className = "at-button") =>
		createButton(label, run, signal, className)

	const picker = createFilePicker("Open project or audio…", TIMELINE_ACCEPT, open)
	const play = button("Play", () => device.toggle(), "at-button at-main"),
		start = button("To start", () => seek(0))
	const place = make("span", "at-place")
	const loop = createSwitch("Loop section", !!timeline.loop, (on) => device.repeat(on))
	loop.element.title = "Repeat the section being heard, or everything if there is none"
	const follow = createSwitch("Follow tempo", device.follow, (on) => {
		device.follow = on
	})
	follow.element.title =
		"On, loops stretch to the transport's tempo. Off, the project keeps its own."
	const sections = make("div"),
		heard = make("div")
	let setHeard: (on: boolean) => void = () => {}
	const out = button("−", () => setZoom(zoom / ZOOM_STEP)),
		into = button("+", () => setZoom(zoom * ZOOM_STEP)),
		fit = button("Fit", () => setZoom(0))
	out.setAttribute("aria-label", "Zoom out")
	into.setAttribute("aria-label", "Zoom in")

	const overview = make("div", "at-overview"),
		strip = make("canvas")
	overview.tabIndex = 0
	overview.setAttribute("role", "slider")
	overview.setAttribute("aria-label", "Position in the arrangement")
	overview.setAttribute("aria-valuemin", "0")
	overview.append(strip)

	const scroller = make("div", "at-scroll"),
		space = make("div", "at-space"),
		corner = make("div", "at-corner"),
		side = make("div", "at-side"),
		heads = make("ul", "at-heads"),
		view = make("canvas", "at-view"),
		playhead = make("div", "at-playhead")
	scroller.tabIndex = 0
	scroller.setAttribute("role", "region")
	scroller.setAttribute("aria-label", "Tracks and clips")
	heads.setAttribute("aria-label", "Tracks")
	view.setAttribute("aria-hidden", "true")
	side.append(heads)
	space.append(corner, side, view, playhead)
	scroller.append(space)

	const mixer = make("div", "at-mixer"),
		notes = make("details", "at-notes"),
		notesTitle = make("summary"),
		notesList = make("ul")
	notes.append(notesTitle, notesList)

	let format: ArrangementExport = "wav"
	const formats = createSelect(
		"Export as",
		ARRANGEMENT_EXPORTS.map(({ id, name }) => ({ name, value: id })),
		format,
		(value) => {
			format = value as ArrangementExport
		}
	)
	const save = button("Export", () => void exportNow())
	const reset = button("Reset levels", () => {
		timeline.resetLevels()
		device.commit()
		drawMixer()
	})
	const forget = button("Remove project", () => {
		const message = `Remove “${timeline.project?.title}” and this browser's copy of its audio? Your own files are not touched.`
		if (globalThis.confirm(message)) {
			device.forget().catch(report)
		}
	})

	const body = make(
		"div",
		"at-stack",
		make("div", "at-bar", play, start, place, loop.element, follow.element),
		make("div", "at-bar", sections, heard, out, into, fit),
		overview,
		scroller,
		mixer,
		notes,
		make("div", "at-bar at-export", formats.element, save, reset, forget)
	)
	const element = make(
		"div",
		"nodrag nopan nowheel audiobus-timeline",
		make("div", "at-stack", make("div", "at-bar", picker, title), about, status, body)
	)
	// Hosts leave drops to a panel that lists their endings. A folder has none, so take them all.
	element.dataset.fileDrop = ""

	// Drawing

	let zoom = 0,
		fitted = true,
		selected = 0,
		levels: number[] = [],
		frame = 0,
		running = 0,
		resizing = 0,
		measuring: ReturnType<typeof setTimeout> | undefined
	const headWidth = () => corner.offsetWidth
	const rowHeight = () => (heads.firstElementChild as HTMLElement | null)?.offsetHeight || 58
	const laneWidth = () => Math.max(1, scroller.clientWidth - headWidth())
	const colors = () => {
		const { color, fontFamily } = getComputedStyle(element)
		return {
			ink: color,
			line: getComputedStyle(corner).borderInlineEndColor,
			surface: getComputedStyle(scroller).backgroundColor,
			accent: getComputedStyle(playhead).backgroundColor,
			font: `11px ${fontFamily || "sans-serif"}`
		}
	}
	/** Zoom, keeping the moment `x` pixels into the lane still. 0 fits the whole arrangement. */
	function setZoom(value: number, x = laneWidth() / 2): void {
		const { arrangement } = timeline
		if (!arrangement || !scroller.clientWidth) {
			return
		}
		const lane = laneWidth()
		const least = Math.max(0.05, (lane - 8) / (arrangement.duration || 1))
		const at = zoom ? (scroller.scrollLeft + x) / zoom : 0
		fitted = value <= least
		zoom = Math.max(least, Math.min(LARGEST_ZOOM, value))
		const width = fitted ? lane : arrangement.duration * zoom + 8
		space.style.inlineSize = `${headWidth() + width}px`
		space.style.blockSize = `${corner.offsetHeight + arrangement.tracks.length * rowHeight()}px`
		scroller.scrollLeft = at * zoom - x
		redraw()
	}
	function redraw(): void {
		frame ||= requestAnimationFrame(() => {
			frame = 0
			draw()
		})
	}
	function draw(): void {
		const { arrangement, time } = timeline
		if (!arrangement || !zoom || !scroller.clientWidth) {
			return
		}
		const palette = colors(),
			region = timeline.player.region(arrangement),
			{ duration } = arrangement
		const { scrollLeft, scrollTop, clientWidth, clientHeight } = scroller
		drawTimeline(view, {
			arrangement,
			peaks: timeline.peaks,
			has: (media) => timeline.has(media),
			zoom,
			left: scrollLeft,
			top: scrollTop,
			width: clientWidth,
			height: clientHeight,
			head: headWidth(),
			ruler: corner.offsetHeight,
			row: rowHeight(),
			loop: region,
			selected,
			colors: palette
		})
		drawOverview(strip, levels, {
			width: overview.clientWidth,
			height: overview.clientHeight,
			played: time / duration,
			loop: region && [region[0] / duration, region[1] / duration],
			shown: [
				scrollLeft / zoom / duration,
				Math.min(1, (scrollLeft + laneWidth()) / zoom / duration)
			],
			colors: palette
		})
		drawPlace()
	}
	/** The playhead and the position in words. With `follow`, scroll to keep it in view. */
	function drawPlace(followed = false): void {
		const { arrangement, time } = timeline
		if (!arrangement) {
			return
		}
		const ahead = () => time * zoom - scroller.scrollLeft
		if (followed && (ahead() > laneWidth() * 0.92 || ahead() < 0)) {
			scroller.scrollLeft = time * zoom - laneWidth() * 0.1
		}
		playhead.hidden = ahead() < 0
		playhead.style.transform = `translateX(${headWidth() + time * zoom}px)`
		const bar = arrangement.booth || arrangement.plain ? "" : barsAndBeats(arrangement, time)
		const clock = `${clockTime(time)} / ${clockTime(arrangement.duration)}`
		const words = bar ? `${bar} · ${clock}` : clock
		if (place.textContent !== words) {
			place.textContent = words
			overview.setAttribute("aria-valuenow", String(Math.round(time)))
			overview.setAttribute("aria-valuetext", bar ? `Bar ${bar}, ${clock}` : clock)
		}
	}
	/** Measure the overview's waveform, once for many files that arrive together */
	function measure(): void {
		clearTimeout(measuring)
		measuring = setTimeout(() => {
			if (timeline.arrangement?.duration) {
				levels = overviewPeaks(timeline.arrangement, timeline.peaks, SLICES)
				redraw()
			}
		}, 150)
	}
	function animate(): void {
		running = 0
		if (timeline.playing && !signal.aborted) {
			drawPlace(true)
			redraw()
			running = requestAnimationFrame(animate)
		}
	}
	function seek(time: number): void {
		device.seek(time)
		drawPlace(true)
		redraw()
	}

	// Track headers and the selected track's levels

	let toggles: Record<"mute" | "solo", BooleanControl>[] = []
	function drawHeads(): void {
		toggles = []
		heads.replaceChildren(
			...timeline.arrangement!.tracks.map((track, index) => {
				const row = make("li", "at-head")
				row.style.setProperty("--color", TRACK_COLORS[index % TRACK_COLORS.length])
				const name = make("button", "at-name", make("b", "", track.name))
				name.type = "button"
				name.title = [track.group, track.name].filter(Boolean).join(" · ")
				if (track.group) {
					name.append(make("small", "", track.group))
				}
				name.addEventListener(EVENT_CLICK, () => select(index), { signal })
				row.append(name)
				if (track.recording) {
					return row
				}
				const toggle = (key: "mute" | "solo", word: string) =>
					createToggle(
						word[0],
						track[key],
						(on) => {
							timeline.setTrack(index, { [key]: on })
							device.commit()
						},
						`${word} ${track.name}`
					)
				toggles[index] = { mute: toggle("mute", "Mute"), solo: toggle("solo", "Solo") }
				row.append(toggles[index].mute.element, toggles[index].solo.element)
				return row
			})
		)
		drawLevels()
	}
	function drawLevels(): void {
		const { arrangement } = timeline
		for (const [index, track] of (arrangement?.tracks ?? []).entries()) {
			const row = heads.children[index]
			row?.toggleAttribute("data-silent", !sounding(track, arrangement!))
			row?.toggleAttribute("data-selected", index === selected)
			row?.querySelector("button")?.setAttribute("aria-pressed", String(index === selected))
			toggles[index]?.mute.set(track.mute)
			toggles[index]?.solo.set(track.solo)
		}
	}
	function select(index: number): void {
		selected = index
		drawLevels()
		drawMixer()
		redraw()
	}
	function drawMixer(): void {
		const index = selected,
			track = timeline.arrangement?.tracks[index]
		if (!track || track.recording) {
			mixer.replaceChildren()
			return
		}
		const onCommit = () => device.commit()
		const back = (levels: Parameters<typeof timeline.setTrack>[1]) => () => {
			timeline.setTrack(index, levels)
			device.commit()
			drawMixer()
		}
		const volume = createSlider({
			label: `${track.name} volume`,
			value: toDecibels(track.volume),
			min: SHUT,
			max: LOUDEST,
			step: 0.5,
			unit: "dB",
			onInput: (level) => timeline.setTrack(index, { volume: fromDecibels(level) }),
			onCommit,
			onReset: back({ volume: 1 })
		})
		const pan = createSlider({
			label: `${track.name} pan`,
			value: Math.round(track.pan * 100),
			min: -100,
			max: 100,
			step: 1,
			unit: "%",
			onInput: (value) => timeline.setTrack(index, { pan: value / 100 }),
			onCommit,
			onReset: back({ pan: 0 })
		})
		mixer.replaceChildren(volume.element, pan.element)
	}

	// The project

	function drawNotes(): void {
		const { project, missing, failed } = timeline
		if (!project) {
			return
		}
		const lines = [
			...missing
				.filter((index) => !failed.has(index))
				.map((index) => `Missing: ${project.media[index].path}`),
			...[...failed].map(
				([index, why]) => `Could not play ${project.media[index].name}: ${why}`
			),
			...project.warnings
		]
		notes.hidden = !lines.length
		notesTitle.textContent = missing.length
			? `${missing.length} of ${count(project.media.length, "audio file")} missing. Drop them, or their folder, here`
			: `${count(lines.length, "note")} about this project`
		notesList.replaceChildren(...lines.map((line) => make("li", "", line)))
	}
	function drawAbout(): void {
		const project = timeline.project!,
			arrangement = timeline.arrangement!
		const tempos = arrangement.tempos.map(({ bpm }) => Number(bpm.toFixed(1)))
		const low = Math.min(...tempos),
			high = Math.max(...tempos)
		const { numerator, denominator } = project.meter
		const kind = project.booth
			? count(project.sections.length, "record")
			: project.plain
				? "Recording"
				: `${low === high ? low : `${low}–${high}`} BPM, ${numerator}/${denominator}`
		const clips = project.tracks.reduce((sum, track) => sum + track.clips.length, 0)
		about.textContent = [
			project.artist,
			kind,
			clockTime(arrangement.duration),
			`${count(project.tracks.length, "track")}, ${count(clips, "clip")}`
		]
			.filter(Boolean)
			.join(" · ")
	}
	function drawProject(): void {
		const project = timeline.project!
		selected = zoom = 0
		fitted = true
		levels = []
		sections.replaceChildren()
		sections.hidden = !project.sections.length
		if (project.sections.length) {
			const names = project.sections.map(({ name }, index) => ({
				name: name || "Marker",
				value: String(index)
			}))
			const jump = createSelect("Section", names, "0", (value) => {
				const section = timeline.arrangement?.sections[Number(value)]
				if (section) {
					seek(section.start)
				}
			})
			sections.append(jump.element)
		}
		heard.replaceChildren()
		heard.hidden = !timeline.heard
		if (timeline.heard) {
			const exact = createSwitch(
				"Play exact recording",
				timeline.heard === "recording",
				(on) => {
					timeline.heard = on ? "recording" : "stems"
					device.commit()
				}
			)
			exact.element.title =
				"Off, the mix is rebuilt from its records' stems, which can be remixed"
			heard.append(exact.element)
			setHeard = exact.set
		}
		follow.element.hidden = !device.canFollow
		corner.textContent = count(project.tracks.length, "track")
		drawHeads()
		drawMixer()
		drawNotes()
		void timeline.loadPeaks()
	}
	let shown: unknown
	function show(): void {
		const { project, arrangement } = timeline
		body.hidden = !project
		title.textContent = project?.title ?? "No project open"
		if (!project || !arrangement) {
			shown = undefined
			about.textContent =
				"Open an ACID project (.acd or .acd-zip), a REAPER project (.rpp), a DJ mix (.awmix) or a recording. Choose the project's audio files with it, or drop its folder here."
			return
		}
		if (project !== shown) {
			shown = project
			drawProject()
		}
		drawAbout()
		drawSettings()
		overview.setAttribute("aria-valuemax", String(Math.round(arrangement.duration)))
		setZoom(fitted ? 0 : zoom)
		measure()
		drawPlaying()
	}
	function drawSettings(): void {
		follow.set(device.follow)
		loop.set(!!timeline.loop)
		redraw()
	}
	function drawPlaying(): void {
		play.textContent = timeline.playing ? "Pause" : "Play"
		if (timeline.playing) {
			running ||= requestAnimationFrame(animate)
		}
		redraw()
	}
	async function exportNow(): Promise<void> {
		save.disabled = true
		try {
			const { file, notes: caveats } = await timeline.export(format, (progress) => {
				status.textContent = `${progress}…`
			})
			download(file)
			status.textContent = [`Saved ${file.name}`, ...caveats].join(", ")
		} catch (error) {
			report(error)
		} finally {
			save.disabled = false
		}
	}

	// Events

	const on = (type: string, run: () => void) => timeline.addEventListener(type, run, { signal })
	on(EVENT_ARRANGEMENT, show)
	on(EVENT_LEVELS, () => {
		drawLevels()
		setHeard(timeline.heard === "recording")
		measure()
		redraw()
	})
	on(EVENT_AUDIO, () => {
		drawNotes()
		redraw()
		void timeline.loadPeaks()
	})
	on(EVENT_PEAKS, () => {
		redraw()
		measure()
	})
	on(EVENT_POSITION, drawSettings)
	on(EVENT_PLAYING, drawPlaying)
	on(EVENT_ENDED, drawPlaying)
	device.addEventListener(
		EVENT_STATUS,
		() => {
			status.textContent = device.status
			drawSettings()
		},
		{ signal }
	)
	scroller.addEventListener(EVENT_SCROLL, redraw, { signal, passive: true })
	scroller.addEventListener(
		EVENT_WHEEL,
		(event) => {
			if (event.ctrlKey) {
				event.preventDefault()
				event.stopPropagation()
				const x = across(scroller, event) - headWidth()
				setZoom(zoom * Math.exp(-event.deltaY / 300), Math.max(0, x))
			}
		},
		{ signal, passive: false }
	)
	/** Pixels into an element, which a host may show at another scale */
	function across(target: HTMLElement, { clientX }: MouseEvent): number {
		const { left, width } = target.getBoundingClientRect()
		return ((clientX - left) * target.offsetWidth) / width
	}
	view.addEventListener(
		EVENT_CLICK,
		(event) => {
			const x = across(view, event) - headWidth()
			if (x >= 0) {
				seek((scroller.scrollLeft + x) / zoom)
			}
		},
		{ signal }
	)
	overview.addEventListener(
		EVENT_CLICK,
		(event) => {
			const { duration } = timeline.arrangement!
			seek((across(overview, event) / overview.offsetWidth) * duration)
		},
		{ signal }
	)
	overview.addEventListener(
		EVENT_KEY_DOWN,
		(event) => {
			const { arrangement, time, bpm } = timeline
			if (!arrangement || !bpm) {
				return
			}
			const { numerator, denominator } = arrangement.meter
			const bar = (60 / bpm) * ((numerator * 4) / denominator)
			const places: Record<string, number> = {
				ArrowLeft: time - bar,
				ArrowDown: time - bar,
				ArrowRight: time + bar,
				ArrowUp: time + bar,
				PageDown: time - bar * 8,
				PageUp: time + bar * 8,
				Home: 0,
				End: arrangement.duration
			}
			if (event.key in places) {
				event.preventDefault()
				event.stopPropagation()
				seek(places[event.key])
			}
		},
		{ signal }
	)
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
			if (holdsFiles(event)) {
				event.preventDefault()
				event.stopPropagation()
				droppedFiles(event.dataTransfer!).then(open).catch(report)
			}
		},
		{ signal }
	)
	const watch =
		typeof ResizeObserver === "function"
			? new ResizeObserver(() => {
					// Not at once, as this can change the size again
					cancelAnimationFrame(resizing)
					resizing = requestAnimationFrame(() => setZoom(fitted ? 0 : zoom))
				})
			: undefined
	watch?.observe(scroller)
	status.textContent = device.status
	show()
	return {
		element,
		close() {
			control.abort()
			watch?.disconnect()
			cancelAnimationFrame(frame)
			cancelAnimationFrame(running)
			cancelAnimationFrame(resizing)
			clearTimeout(measuring)
		}
	}
}
