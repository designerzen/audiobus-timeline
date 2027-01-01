/** Bars that show how loud tracks are. Their sound can be heard, so screen readers skip them. */
import type { TimelineContext } from "./context.ts"
import { make } from "./gadgets.ts"

const QUIETEST = -48
/** How much of its height a bar falls by in a frame */
const FALL = 0.025

export class Meters {
	private bars: { track: number; bar: HTMLElement; height: number }[] = []
	private readonly context: TimelineContext

	constructor(context: TimelineContext) {
		this.context = context
	}
	create(track: number): HTMLElement {
		const bar = make("i")
		const meter = make("span", "at-meter", bar)
		meter.setAttribute("aria-hidden", "true")
		this.bars.push({ track, bar, height: 0 })
		return meter
	}
	/** Draw the levels now. Resolves to whether any bar is still falling. */
	draw(): boolean {
		this.bars = this.bars.filter(({ bar }) => bar.isConnected)
		const { player } = this.context.timeline
		const heard = new Map<number, number>()
		let moving = false
		for (const entry of this.bars) {
			const { track, bar } = entry
			if (!heard.has(track)) {
				heard.set(track, player.level(track))
			}
			const decibels = 20 * Math.log10(heard.get(track)! || 1e-6)
			const height = Math.min(1, Math.max(0, 1 - decibels / QUIETEST))
			const next = Math.max(height, entry.height - FALL, 0)
			if (next !== entry.height) {
				entry.height = next
				bar.style.setProperty("--level", next.toFixed(3))
				bar.toggleAttribute("data-hot", decibels > 0)
				moving = true
			}
		}
		return moving
	}
}
