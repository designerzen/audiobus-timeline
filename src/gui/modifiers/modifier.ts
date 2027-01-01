import type { AudioArrangement } from "../../arrangement.ts"
import type { Edit } from "../../editing/edit.ts"
import type { Editing } from "../../editing/editing.ts"

/** A place under the pointer, and the keys held with it */
export interface Pointer {
	/** Pixels from the first moment in view */
	x: number
	/** Pixels from the top of the first row */
	y: number
	time: number
	/** Leaves the grid */
	shift: boolean
	/** Copies, or adds to what is selected */
	command: boolean
	alt: boolean
}

/** One drag, from when it has moved far enough to count */
export interface Modifier {
	update(pointer: Pointer): void
	approve(): void
	cancel(): void
}

/** A drag that edits. Each movement runs the edit again on what was there when it began. */
export abstract class EditModifier implements Modifier {
	protected readonly editing: Editing
	protected readonly before: AudioArrangement
	protected abstract readonly label: string

	constructor(editing: Editing) {
		this.editing = editing
		this.before = editing.arrangement!
	}
	protected abstract edit(pointer: Pointer): Edit

	update(pointer: Pointer): void {
		this.editing.preview(this.edit(pointer))
	}
	approve(): void {
		this.editing.commit(this.label)
	}
	cancel(): void {
		this.editing.cancel()
	}
}
