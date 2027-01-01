/** Turns presses into clicks and drags, and pinches into zooming */
import { EVENT_KEY_DOWN } from "./gui-events.ts"
import type { Modifier, Pointer } from "./modifiers/modifier.ts"

/** Pixels a press can wander and still be a click */
const SLACK = 3

interface Place {
	clientX: number
	clientY: number
}
/** What a press could turn into */
export interface Press {
	begin(): Modifier
	click(): void
}
export interface DraggingOptions {
	press(event: PointerEvent): Press | undefined
	pointerOf(event: MouseEvent): Pointer
	/** Whether a touch there drags something, rather than scrolling */
	holds(touch: Place): boolean
	/** Scroll towards a place past the edge. Returns whether there was any need to. */
	scroll(event: Place): boolean
	scale(factor: number, at: Place): void
	signal: AbortSignal
}

export function installDragging(
	target: HTMLElement,
	focus: HTMLElement,
	{ press, pointerOf, holds, scroll, scale, signal }: DraggingOptions
): { readonly active: boolean } {
	let held: { press: Press; from: PointerEvent; modifier?: Modifier } | undefined
	let last: PointerEvent | undefined,
		frame = 0
	const finish = (end?: (modifier: Modifier) => void) => {
		const { modifier } = held ?? {}
		held = undefined
		cancelAnimationFrame(frame)
		frame = 0
		if (modifier) {
			end?.(modifier)
		}
	}
	/** Past the edge, the lanes move under a pointer that is still */
	const follow = () => {
		frame = 0
		if (held?.modifier && last && scroll(last)) {
			held.modifier.update(pointerOf(last))
			frame = requestAnimationFrame(follow)
		}
	}
	target.addEventListener(
		"pointerdown",
		(event) => {
			if (event.button || held || !event.isPrimary) {
				return
			}
			focus.focus({ preventScroll: true })
			const pressed = press(event)
			if (pressed) {
				held = { press: pressed, from: event }
				target.setPointerCapture(event.pointerId)
			}
		},
		{ signal }
	)
	target.addEventListener(
		"pointermove",
		(event) => {
			if (!held || event.pointerId !== held.from.pointerId) {
				return
			}
			const { from } = held
			const moved = Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY)
			if (!held.modifier && moved <= SLACK) {
				return
			}
			held.modifier ??= held.press.begin()
			last = event
			held.modifier.update(pointerOf(event))
			frame ||= requestAnimationFrame(follow)
		},
		{ signal }
	)
	target.addEventListener(
		"pointerup",
		(event) => {
			if (!held || event.pointerId !== held.from.pointerId) {
				return
			}
			if (held.modifier) {
				finish((modifier) => modifier.approve())
			} else {
				const { press: clicked } = held
				finish()
				clicked.click()
			}
		},
		{ signal }
	)
	target.addEventListener("pointercancel", () => finish((modifier) => modifier.cancel()), {
		signal
	})
	// Ahead of the keys' own handler, as Escape has another meaning there
	focus.addEventListener(
		EVENT_KEY_DOWN,
		(event) => {
			if (held?.modifier) {
				event.preventDefault()
				event.stopImmediatePropagation()
				if (event.key === "Escape") {
					finish((modifier) => modifier.cancel())
				}
			}
		},
		{ signal, capture: true }
	)

	// Touch: one finger scrolls unless it has hold of something, and two zoom
	let apart = 0
	const spread = ({ touches: [a, b] }: TouchEvent) => ({
		apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
		middle: { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }
	})
	target.addEventListener(
		"touchstart",
		(event) => {
			if (event.touches.length === 2) {
				event.preventDefault()
				finish((modifier) => modifier.cancel())
				apart = spread(event).apart
			} else if (event.touches.length === 1 && holds(event.touches[0])) {
				event.preventDefault()
			}
		},
		{ signal, passive: false }
	)
	target.addEventListener(
		"touchmove",
		(event) => {
			if (event.touches.length === 2 && apart) {
				event.preventDefault()
				const now = spread(event)
				scale(now.apart / apart, now.middle)
				apart = now.apart
			}
		},
		{ signal, passive: false }
	)
	target.addEventListener("touchend", () => (apart = 0), { signal })
	signal.addEventListener("abort", () => finish())
	return {
		get active() {
			return held?.modifier !== undefined
		}
	}
}
