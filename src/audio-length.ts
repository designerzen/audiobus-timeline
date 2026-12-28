/** Seconds of audio in a WAV or FLAC file, from its header alone. Undefined for other files. */
export async function audioLength(file: Blob): Promise<number | undefined> {
	const view = async (from: number, size: number) =>
		new DataView(await file.slice(from, from + size).arrayBuffer())
	const name = (data: DataView, at: number) =>
		String.fromCharCode(...[0, 1, 2, 3].map((i) => data.getUint8(at + i)))
	const head = await view(0, 26)
	if (head.byteLength < 26) {
		return undefined
	}
	if (name(head, 0) === "fLaC") {
		const rate = head.getUint32(18) >>> 12
		const samples = (head.getUint8(21) & 15) * 2 ** 32 + head.getUint32(22)
		return rate && samples ? samples / rate : undefined
	}
	if (name(head, 0) !== "RIFF" || name(head, 8) !== "WAVE") {
		return undefined
	}
	let bytesPerSecond = 0
	for (let at = 12, chunks = 0; at + 8 <= file.size && chunks < 200; chunks++) {
		const chunk = await view(at, 20)
		const id = name(chunk, 0),
			size = chunk.getUint32(4, true)
		if (id === "fmt " && chunk.byteLength >= 20) {
			bytesPerSecond = chunk.getUint32(16, true)
		} else if (id === "data") {
			const held = Math.min(size, file.size - at - 8)
			return bytesPerSecond ? held / bytesPerSecond : undefined
		}
		at += 8 + size + (size % 2)
	}
	return undefined
}
