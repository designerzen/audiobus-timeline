export interface StretchOptions {
	/** Points of [output sample, input sample], straight between them and beyond the ends */
	map: [number, number][]
	/** Samples to make */
	length: number
	semitones: number
	/** Read round and round the input, for loops */
	wrap: boolean
}

interface Job {
	resolve(channels: Float32Array[]): void
	reject(error: Error): void
}

let worker: Worker | undefined,
	jobs = 0
const waiting = new Map<number, Job>()

function open(): Worker {
	const made = new Worker(new URL("./stretch-worker.js", import.meta.url), { type: "module" })
	made.onmessage = ({ data }) => {
		const job = waiting.get(data.id)
		waiting.delete(data.id)
		if (data.error) {
			job?.reject(new Error(data.error))
		} else {
			job?.resolve(data.channels)
		}
	}
	made.onerror = (event) => {
		for (const job of waiting.values()) {
			job.reject(new Error(event.message || "Time-stretching is unavailable"))
		}
		waiting.clear()
		worker = undefined
	}
	return made
}

/** Change a buffer's speed and pitch apart from each other, in a worker */
export function stretch(buffer: AudioBuffer, options: StretchOptions): Promise<Float32Array[]> {
	return new Promise((resolve, reject) => {
		const id = ++jobs
		worker ??= open()
		waiting.set(id, { resolve, reject })
		const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
			buffer.getChannelData(channel)
		)
		worker.postMessage({ id, channels, sampleRate: buffer.sampleRate, ...options })
	})
}
