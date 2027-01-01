/** What the project is, what it lacks, and saving it elsewhere */
import { clockTime } from "../../clock-time.ts"
import { EVENT_HISTORY } from "../../editing/editing.ts"
import { ARRANGEMENT_EXPORTS, type ArrangementExport } from "../../export.ts"
import { EVENT_ARRANGEMENT, EVENT_AUDIO, EVENT_EDIT } from "../../timeline.ts"
import { count } from "../commands.ts"
import type { TimelineContext } from "../context.ts"
import { download } from "../files.ts"
import { createButton, createSelect, make } from "../gadgets.ts"

const NOTHING_OPEN =
	"Open an ACID project (.acd or .acd-zip), a REAPER project (.rpp), a DJ mix (.awmix) or a recording. Choose the project's audio files with it, or drop its folder here."

/** The project's name, and a line about it */
export function createAbout(context: TimelineContext): [HTMLElement, HTMLElement] {
	const { timeline } = context
	const title = make("h3", "at-title"),
		about = make("p", "at-about")
	function update(): void {
		const { project } = timeline
		title.textContent = project?.title ?? "No project open"
		if (!project) {
			about.textContent = NOTHING_OPEN
			return
		}
		const tempos = timeline.arrangement!.tempos.map(({ bpm }) => Number(bpm.toFixed(1)))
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
			clockTime(timeline.arrangement!.duration),
			`${count(project.tracks.length, "track")}, ${count(clips, "clip")}`
		]
			.filter(Boolean)
			.join(" · ")
	}
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_EDIT], update)
	update()
	return [title, about]
}

/** Missing files, and what was left out when the project was read */
export function createNotes(context: TimelineContext): HTMLElement {
	const { timeline } = context
	const title = make("summary"),
		list = make("ul"),
		element = make("details", "at-notes", title, list)
	function update(): void {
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
		element.hidden = !lines.length
		title.textContent = missing.length
			? `${missing.length} of ${count(project.media.length, "audio file")} missing. Drop them, or their folder, here`
			: `${count(lines.length, "note")} about this project`
		list.replaceChildren(...lines.map((line) => make("li", "", line)))
	}
	context.on(timeline, [EVENT_ARRANGEMENT, EVENT_AUDIO], update)
	update()
	return element
}

export function createProjectBar(context: TimelineContext): HTMLElement {
	const { device, timeline, editing, say, signal } = context
	const report = (error: unknown) => say(error instanceof Error ? error.message : String(error))
	const button = (label: string, run: () => void) => createButton(label, run, signal, "at-button")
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
	async function exportNow(): Promise<void> {
		save.disabled = true
		try {
			const { file, notes } = await timeline.export(format, (progress) => say(`${progress}…`))
			download(file)
			say([`Saved ${file.name}`, ...notes].join(", "))
		} catch (error) {
			report(error)
		} finally {
			save.disabled = false
		}
	}
	const revert = button("Discard edits", () => {
		// Undo brings them back
		editing.run("Discard edits", { arrangement: timeline.source! })
		say("Back to how the file has it. Undo brings your edits back.")
	})
	const forget = button("Remove project", () => {
		const message = `Remove “${timeline.project?.title}” and this browser's copy of its audio? Your own files are not touched.`
		if (globalThis.confirm(message)) {
			device.forget().catch(report)
		}
	})
	const update = () => {
		revert.disabled = !timeline.edited
	}
	context.on(timeline, [EVENT_ARRANGEMENT], update)
	context.on(editing, [EVENT_HISTORY], update)
	update()
	return make("div", "at-bar at-export", formats.element, save, revert, forget)
}
