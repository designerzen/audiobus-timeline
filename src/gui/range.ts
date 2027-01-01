export const EVENT_RANGE = "range"

/** Pixels a second */
const LARGEST_ZOOM = 3000
/** Browsers cannot lay out anything much wider */
const WIDEST = 15e6
/** Pixels to keep clear at the end */
const MARGIN = 12

/** The stretch of time in view, and how seconds and pixels convert. Pixels are from the start of
 * the lanes, which the track headers are not part of.
 */
export class TimelineRange extends EventTarget {
	private pixels = 0
	private from = 0
	private span = 1
	private lanes = 1
	private whole = true

	/** Pixels a second */
	get zoom(): number {
		return this.pixels
	}
	/** Pixels scrolled */
	get left(): number {
		return this.from
	}
	set left(left: number) {
		this.set(this.pixels, left)
	}
	get width(): number {
		return this.lanes
	}
	get duration(): number {
		return this.span
	}
	/** Whether it keeps the whole arrangement in view */
	get fitted(): boolean {
		return this.whole
	}
	/** The times at either side */
	get start(): number {
		return this.toTime(0)
	}
	get end(): number {
		return this.toTime(this.lanes)
	}
	/** Pixels from the first moment to the last, with room after it to move clips into */
	get size(): number {
		const room = this.whole ? 0 : this.lanes / 2
		return Math.max(this.lanes, this.span * this.pixels + room)
	}
	toX(time: number): number {
		return time * this.pixels - this.from
	}
	toTime(x: number): number {
		return (x + this.from) / (this.pixels || 1)
	}

	/** Take on another size of window or length of arrangement */
	resize(lanes: number, duration: number): void {
		this.lanes = Math.max(1, lanes)
		this.span = duration || 1
		if (this.whole) {
			this.fit()
		} else {
			this.set(this.pixels, this.from)
		}
	}
	fit(): void {
		this.whole = true
		this.set(this.fitting, 0)
	}
	private get fitting(): number {
		return Math.max(1, this.lanes - MARGIN) / this.span
	}
	/** Zoom by a factor, keeping what is at `x` still */
	scale(factor: number, x = this.lanes / 2): void {
		const time = this.toTime(x)
		const most = Math.max(this.fitting, Math.min(LARGEST_ZOOM, WIDEST / this.span))
		const zoom = Math.min(most, Math.max(this.fitting, this.pixels * factor))
		this.whole = zoom <= this.fitting
		this.set(zoom, time * zoom - x)
	}
	/** Show a stretch of time, with a little either side */
	show(start: number, end: number): void {
		const length = Math.max(0.02, end - start)
		this.scale((this.lanes * 0.9) / length / this.pixels)
		this.left = ((start + end) / 2) * this.pixels - this.lanes / 2
	}
	/** Scroll only if a time is out of view */
	reveal(time: number): void {
		const x = this.toX(time)
		if (x < 0 || x > this.lanes * 0.92) {
			this.left = time * this.pixels - this.lanes * 0.1
		}
	}
	private set(zoom: number, left: number): void {
		const before = [this.pixels, this.from, this.size]
		this.pixels = zoom
		this.from = Math.max(0, Math.min(this.size - this.lanes, left))
		const after = [this.pixels, this.from, this.size]
		if (after.some((value, index) => value !== before[index])) {
			this.dispatchEvent(new Event(EVENT_RANGE))
		}
	}
}
