const label = (view: DataView, at: number, text: string) =>
	[...text].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)))

/** 16-bit stereo WAV */
export function encodeWav(
	left: Float32Array,
	right: Float32Array,
	sampleRate: number
): ArrayBuffer {
	const { length } = left
	const buffer = new ArrayBuffer(44 + length * 4),
		view = new DataView(buffer)
	label(view, 0, "RIFF")
	view.setUint32(4, 36 + length * 4, true)
	label(view, 8, "WAVEfmt ")
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, 2, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, sampleRate * 4, true)
	view.setUint16(32, 4, true)
	view.setUint16(34, 16, true)
	label(view, 36, "data")
	view.setUint32(40, length * 4, true)
	const write = (at: number, value: number) => {
		const level = Math.min(1, Math.max(-1, value))
		view.setInt16(at, level < 0 ? level * 0x8000 : level * 0x7fff, true)
	}
	for (let i = 0, at = 44; i < length; i++, at += 4) {
		write(at, left[i])
		write(at + 2, right[i])
	}
	return buffer
}

/** 32-bit float stereo WAV, which keeps peaks over full scale for a studio program */
export function encodeFloatWav(
	left: Float32Array,
	right: Float32Array,
	sampleRate: number
): ArrayBuffer {
	const { length } = left
	const buffer = new ArrayBuffer(58 + length * 8),
		view = new DataView(buffer)
	label(view, 0, "RIFF")
	view.setUint32(4, buffer.byteLength - 8, true)
	label(view, 8, "WAVEfmt ")
	view.setUint32(16, 18, true)
	view.setUint16(20, 3, true)
	view.setUint16(22, 2, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, sampleRate * 8, true)
	view.setUint16(32, 8, true)
	view.setUint16(34, 32, true)
	label(view, 38, "fact")
	view.setUint32(42, 4, true)
	view.setUint32(46, length, true)
	label(view, 50, "data")
	view.setUint32(54, length * 8, true)
	for (let i = 0, at = 58; i < length; i++, at += 8) {
		view.setFloat32(at, left[i], true)
		view.setFloat32(at + 4, right[i], true)
	}
	return buffer
}
