import {
	EVENT_CHANGE,
	EVENT_CHECKED_CHANGE,
	EVENT_CLICK,
	EVENT_DOUBLE_CLICK,
	EVENT_INPUT,
	EVENT_PRESSED_CHANGE,
	EVENT_VALUE_CHANGE
} from "./gui-events.ts"

type GadgetElement<T> = HTMLElement & T

/** The gadgets need form-associated custom elements; without them the markup stays plain. */
const gadgetsSupported = () =>
	typeof HTMLElement !== "undefined" &&
	typeof HTMLElement.prototype.attachInternals === "function"

const load = (gadget: () => Promise<unknown>) => {
	if (gadgetsSupported()) {
		void gadget()
	}
}

export function make<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	...children: Array<Node | string>
): HTMLElementTagNameMap[K]
export function make(
	tag: string,
	className?: string,
	...children: Array<Node | string>
): HTMLElement
export function make(tag: string, className = "", ...children: Array<Node | string>): HTMLElement {
	const element = document.createElement(tag)
	if (className) {
		element.className = className
	}
	element.append(...children)
	return element
}

const liveStatus = () => {
	const status = make("p", "sr-only")
	status.dataset.feedback = ""
	status.setAttribute("role", "status")
	return status
}

export function createButton(
	label: string,
	run: () => void,
	signal: AbortSignal,
	className = ""
): HTMLButtonElement {
	const button = make("button", className, label)
	button.type = "button"
	button.addEventListener(EVENT_CLICK, run, { signal })
	return button
}

export interface SliderOptions {
	label: string
	value: number
	min: number
	max: number
	step: number
	unit?: string
	name?: string
	description?: string
	/** Runs for every movement, so the sound follows the hand. */
	onInput(value: number): void
	/** Runs once a movement settles. */
	onCommit?(): void
	/** Double-clicking the track calls this to restore the default. */
	onReset?(): void
}

export interface SliderControl {
	readonly element: HTMLElement
	set(value: number): void
}

const tidy = (value: number) => Number(value.toFixed(6))

export function createSlider(options: SliderOptions): SliderControl {
	load(() => import("accessible-gadgets/src/components/slider"))
	const { min, max, step } = options
	const slider = document.createElement("ag-slider") as GadgetElement<{ value: number }>
	let current = tidy(options.value)
	for (const [name, value] of Object.entries({
		label: options.label,
		min: tidy(min),
		max: tidy(max),
		step: tidy(step),
		value: current,
		// One press of − or + covers a musical distance; the arrow keys keep the fine step.
		"button-step": tidy(Math.max(step, Math.round((max - min) / 50 / step) * step)),
		units: options.unit,
		name: options.name,
		description: options.description
	})) {
		if (value !== undefined) {
			slider.setAttribute(name, String(value))
		}
	}
	slider.toggleAttribute("compact", true)

	const bipolar = min < 0 && max > 0
	const percent = (value: number) => ((value - min) / (max - min)) * 100
	const fill = () => {
		if (bipolar) {
			const zero = percent(0)
			const position = percent(current)
			slider.style.setProperty("--at-fill-start", `${Math.min(zero, position)}%`)
			slider.style.setProperty("--at-fill-size", `${Math.abs(position - zero)}%`)
		}
	}
	if (bipolar) {
		slider.toggleAttribute("data-bipolar", true)
		slider.style.setProperty("--at-zero", `${percent(0)}%`)
		fill()
	}

	const read = () => {
		const next = Number(slider.value)
		if (Number.isFinite(next) && next !== current) {
			current = Math.min(max, Math.max(min, next))
			fill()
			options.onInput(current)
		}
	}
	slider.addEventListener(EVENT_INPUT, (event) => {
		event.stopPropagation()
		read()
	})
	slider.addEventListener(EVENT_CHANGE, (event) => {
		event.stopPropagation()
		read()
		options.onCommit?.()
	})
	slider.addEventListener(EVENT_DOUBLE_CLICK, (event) => {
		const onButton = event.composedPath().some((target) => target instanceof HTMLButtonElement)
		if (!onButton) {
			options.onReset?.()
		}
	})
	return {
		element: slider,
		set(value) {
			const next = tidy(value)
			if (next === current) {
				return
			}
			current = next
			fill()
			// Writing the property before the element upgrades would hide its accessor for good.
			if (customElements.get("ag-slider")) {
				slider.value = next
			} else {
				slider.setAttribute("value", String(next))
			}
		}
	}
}

export interface ChoiceControl {
	readonly element: HTMLElement
	set(value: string): void
}

const choiceSetter =
	(tag: string, control: GadgetElement<{ value: string }>) =>
	(value: string): void => {
		if (!customElements.get(tag)) {
			control.setAttribute("default-value", value)
		} else if (control.value !== value) {
			control.value = value
		}
	}

const onChoice = (control: HTMLElement, change: (value: string) => void) => {
	control.addEventListener(EVENT_VALUE_CHANGE, (event) => {
		const value = (event as CustomEvent<{ value: unknown }>).detail?.value
		if (event.target === control && typeof value === "string" && value) {
			change(value)
		}
	})
}

export function createSelect(
	label: string,
	choices: ReadonlyArray<{ name: string; value: string; disabled?: boolean }>,
	selected: string,
	change: (value: string) => void,
	name?: string
): ChoiceControl {
	load(() => import("accessible-gadgets/src/components/select"))
	const control = make("ui-select") as GadgetElement<{ value: string }>
	if (name) {
		control.setAttribute("name", name)
	}
	control.setAttribute("default-value", selected)
	const caption = make("ui-select-label", "", make("label", "", label))
	caption.setAttribute("as-child", "")
	const trigger = make("button", "select-trigger", make("ui-select-value"))
	trigger.type = "button"
	const content = make("ui-select-content")
	for (const { name, value, disabled } of choices) {
		const indicator = make("ui-select-item-indicator", "", "✓")
		indicator.setAttribute("aria-hidden", "true")
		const item = make("ui-select-item", "", make("ui-select-item-text", "", name), indicator)
		item.setAttribute("value", value)
		item.toggleAttribute("disabled", Boolean(disabled))
		content.append(item)
	}
	control.append(caption, make("ui-select-trigger", "", trigger), content)
	onChoice(control, change)
	return {
		element: make("ag-select", "", control, liveStatus()),
		set: choiceSetter("ui-select", control)
	}
}

let fields = 0
/** A line of text, given to `change` once it is settled */
export function createInput(
	label: string,
	value: string,
	change: (value: string) => void
): HTMLElement {
	load(() => import("accessible-gadgets/src/components/input"))
	const input = make("input")
	input.id = `at-field-${++fields}`
	input.type = "text"
	input.value = value
	const caption = make("label", "", label)
	caption.htmlFor = input.id
	const title = make("ui-field-label", "", caption)
	title.setAttribute("as-child", "")
	input.addEventListener(EVENT_CHANGE, () => change(input.value))
	return make(
		"ag-input",
		"",
		make("ui-field", "", title, make("ui-input", "", input)),
		liveStatus()
	)
}

/** Adds a stylesheet to the page the first time something needs it. */
export function installStyle(id: string, css: string): void {
	if (!document.getElementById(id)) {
		const style = make("style", "", css)
		style.id = id
		document.head.append(style)
	}
}

export interface BooleanControl {
	readonly element: HTMLElement
	set(on: boolean): void
}

export function createToggle(
	label: string,
	pressed: boolean,
	change: (pressed: boolean) => void,
	accessibleName = label
): BooleanControl {
	load(() => import("accessible-gadgets/src/components/toggle"))
	const button = make("button", "", label)
	button.type = "button"
	if (accessibleName !== label) {
		button.setAttribute("aria-label", accessibleName)
	}
	const control = make("ui-toggle", "", button) as GadgetElement<{ pressed: boolean }>
	control.toggleAttribute("default-pressed", pressed)
	let current = pressed
	control.addEventListener(EVENT_PRESSED_CHANGE, (event) => {
		const next = Boolean((event as CustomEvent<{ value: boolean }>).detail?.value)
		if (next !== current) {
			current = next
			change(next)
		}
	})
	return {
		element: make("ag-toggle", "", control, liveStatus()),
		set(on) {
			if (on === current) {
				return
			}
			current = on
			if (customElements.get("ui-toggle")) {
				control.pressed = on
			} else {
				control.toggleAttribute("default-pressed", on)
			}
		}
	}
}

export function createSwitch(
	label: string,
	checked: boolean,
	change: (checked: boolean) => void
): BooleanControl {
	load(() => import("accessible-gadgets/src/components/switch"))
	const control = make("ui-switch", "", make("ui-switch-thumb")) as GadgetElement<{
		checked: boolean
	}>
	control.toggleAttribute("default-checked", checked)
	let current = checked
	control.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
		const next = Boolean((event as CustomEvent<{ value: boolean }>).detail?.value)
		if (next !== current) {
			current = next
			change(next)
		}
	})
	const caption = make("label", "choice-label switch-label", make("span", "", label), control)
	return {
		element: make("ag-switch", "", make("ui-field", "", caption), liveStatus()),
		set(on) {
			if (on === current) {
				return
			}
			current = on
			if (customElements.get("ui-switch")) {
				control.checked = on
			} else {
				control.toggleAttribute("default-checked", on)
			}
		}
	}
}

export function createFilePicker(
	label: string,
	accept: string,
	change: (files: readonly File[]) => void
): HTMLElement {
	load(() => import("accessible-gadgets/src/components/file"))
	const button = make("button", "", label)
	button.type = "button"
	const control = make(
		"ui-file-input",
		"",
		make("ui-file-input-trigger", "", button)
	) as GadgetElement<{ value: readonly File[] }>
	control.setAttribute("accept", accept)
	control.setAttribute("multiple", "")
	control.setAttribute("aria-label", label)
	control.addEventListener(EVENT_VALUE_CHANGE, (event) => {
		const files = (event as CustomEvent<{ value: readonly File[] }>).detail?.value
		if (files?.length) {
			change([...files])
			// Emptying the picker lets the same files be chosen again
			queueMicrotask(() => {
				control.value = []
			})
		}
	})
	return make("ag-file", "", control)
}
