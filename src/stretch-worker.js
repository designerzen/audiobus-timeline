// Time-stretch and pitch-shift audio ahead of playback.
// map: [output sample, input sample] points, straight between them and
// beyond the ends, so tempo changes inside a clip land on the right beat.
import Stretch from "./vendor/signalsmith-stretch.js"
const ready = Stretch().then((m) => (m._main?.(), m))
const BLOCK = 512

self.onmessage = async ({ data }) => {
	const { id, channels, sampleRate, map, length, semitones, wrap } = data
	try {
		const m = await ready
		m._presetDefault(channels.length, sampleRate)
		m._reset()
		m._setTransposeSemitones(semitones, 8000 / sampleRate)
		let segment = 1
		const source = (o) => {
			while (segment < map.length - 1 && map[segment][0] < o) {
				segment++
			}
			const [[x0, y0], [x1, y1]] = [map[segment - 1], map[segment]]
			return y0 + ((o - x0) * (y1 - y0)) / (x1 - x0)
		}
		let fastest = 1
		for (let i = 1; i < map.length; i++) {
			fastest = Math.max(fastest, (map[i][1] - map[i - 1][1]) / (map[i][0] - map[i - 1][0]))
		}
		const capacity = Math.ceil(BLOCK * fastest) + 8
		const pointer = m._setBuffers(channels.length, capacity)
		// Let the stretcher fill before the first sample that is kept.
		const warm = m._blockSamples() * 2
		const skip = warm + m._outputLatency()
		const lead = m._inputLatency()
		const size = channels[0].length
		const out = channels.map(() => new Float32Array(length))
		let read = Math.round(source(-warm) + lead)
		for (let at = 0; at < length + skip; at += BLOCK) {
			const next = Math.max(read, Math.round(source(at + BLOCK - warm) + lead))
			const count = Math.min(capacity, next - read)
			for (let c = 0; c < channels.length; c++) {
				const input = new Float32Array(m.HEAP8.buffer, pointer + capacity * 4 * c, count)
				const from = channels[c]
				for (let i = 0; i < count; i++) {
					let x = read + i
					if (wrap) {
						x = ((x % size) + size) % size
					}
					input[i] = x >= 0 && x < size ? from[x] : 0
				}
			}
			m._process(count, BLOCK)
			read = next
			for (let c = 0; c < channels.length; c++) {
				const block = new Float32Array(
					m.HEAP8.buffer,
					pointer + capacity * 4 * (channels.length + c),
					BLOCK
				)
				const to = at - skip
				const first = Math.max(0, -to)
				const last = Math.min(BLOCK, length - to)
				if (last > first) {
					out[c].set(block.subarray(first, last), to + first)
				}
			}
		}
		self.postMessage(
			{ id, channels: out },
			out.map((c) => c.buffer)
		)
	} catch (error) {
		self.postMessage({ id, error: String(error?.message || error) })
	}
}
