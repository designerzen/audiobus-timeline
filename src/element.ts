import { OutputTimeline, type OutputTimelineOptions } from "./output-timeline.ts"

export const TIMELINE_TAG = "audiobus-timeline"

const Base = globalThis.HTMLElement ?? (class {} as typeof HTMLElement)

/** `<audiobus-timeline>`: a timeline for pages that are not Audiobus hosts.
 *
 * Set `options` before adding it to the page to use an audio context of your own, or to have it
 * keep projects in the browser.
 */
export class AudiobusTimelineElement extends Base {
	options: Partial<OutputTimelineOptions> = {}
	device?: OutputTimeline
	private context?: AudioContext

	async connectedCallback(): Promise<void> {
		if (this.device) {
			return
		}
		const { audioContext } = this.options
		this.context = audioContext ? undefined : new AudioContext()
		this.device = new OutputTimeline({
			keep: false,
			...this.options,
			audioContext: audioContext ?? this.context!
		})
		this.append(await this.device.createGui())
	}
	/** Open a project, mix or recording, with any audio it needs */
	async open(files: readonly File[]): Promise<void> {
		await this.device?.open(files)
	}
	disconnectedCallback(): void {
		// Moving it within a page takes it out and puts it straight back
		queueMicrotask(() => {
			if (!this.isConnected) {
				void this.device?.destroy()
				void this.context?.close()
				this.device = this.context = undefined
			}
		})
	}
}

export function defineTimelineElement(): void {
	if (globalThis.customElements && !customElements.get(TIMELINE_TAG)) {
		customElements.define(TIMELINE_TAG, AudiobusTimelineElement)
	}
}
