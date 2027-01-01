import type { AudioArrangement } from "../arrangement.ts"
import { parametersOf, type Lane } from "../editing/automation.ts"

export const EVENT_LAYOUT = "layout"

const SMALLEST = 44
const LARGEST = 180
const LANE = 52

interface Place {
	/** Pixels from the top of the first row */
	y: number
	height: number
}
/** A row across the timeline. The tempo and a DJ set's crossfader can be seen but not edited. */
type RowKind =
	| { kind: "tempo" | "crossfader"; name: string }
	| { kind: "track"; track: number }
	| ({ kind: "automation" } & Lane)
export type Row = Place & RowKind
export type TrackRow = Extract<Row, { kind: "track" }>
export type AutomationRow = Extract<Row, { kind: "automation" }>

/** Which rows there are, and where: the project's own, then each track with its automation */
export class LaneLayout extends EventTarget {
	rows: readonly Row[] = []
	height = 0
	private arrangement?: AudioArrangement
	private tall = 68
	/** IDs of the tracks whose automation is shown, as their indexes can change */
	private readonly open = new Set<number>()

	get trackHeight(): number {
		return this.tall
	}
	set trackHeight(height: number) {
		this.tall = Math.round(Math.min(LARGEST, Math.max(SMALLEST, height)))
		this.place()
	}
	update(arrangement: AudioArrangement | undefined): void {
		this.arrangement = arrangement
		this.place()
	}
	isOpen(track: number): boolean {
		const id = this.arrangement?.tracks[track]?.id
		return id !== undefined && this.open.has(id)
	}
	toggle(track: number, open = !this.isOpen(track)): void {
		const id = this.arrangement?.tracks[track]?.id
		if (id !== undefined) {
			this.open[open ? "add" : "delete"](id)
			this.place()
		}
	}
	/** Show or hide the automation of every track */
	toggleAll(open: boolean): void {
		this.open.clear()
		for (const { id, recording } of this.arrangement?.tracks ?? []) {
			if (open && !recording) {
				this.open.add(id)
			}
		}
		this.place()
	}
	/** The row at a height, or undefined past the last */
	at(y: number): Row | undefined {
		return this.rows.find((row) => y >= row.y && y < row.y + row.height)
	}
	/** The track that a row belongs to */
	trackAt(y: number): number | undefined {
		const row = this.at(y)
		return row && "track" in row ? row.track : undefined
	}
	rowOf(track: number): TrackRow | undefined {
		return this.rows.find((row): row is TrackRow => row.kind === "track" && row.track === track)
	}
	private place(): void {
		const rows: Row[] = []
		let y = 0
		const add = (row: RowKind, height: number) => {
			rows.push({ ...row, y, height })
			y += height
		}
		const { tempos = [], booth, tracks = [] } = this.arrangement ?? {}
		if (tempos.length > 1) {
			add({ kind: "tempo", name: "Tempo" }, LANE)
		}
		if (booth?.length) {
			add({ kind: "crossfader", name: "Crossfader" }, LANE)
		}
		for (const [track, one] of tracks.entries()) {
			add({ kind: "track", track }, this.tall)
			if (this.open.has(one.id)) {
				for (const parameter of parametersOf(one)) {
					add({ kind: "automation", track, parameter }, LANE)
				}
			}
		}
		this.rows = rows
		this.height = y
		this.dispatchEvent(new Event(EVENT_LAYOUT))
	}
}
