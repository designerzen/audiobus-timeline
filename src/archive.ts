export interface BlobArchiveEntry {
	/** Path inside the archive. Never use it as a path on disk. */
	name: string
	read(): Promise<File>
}
const utf8 = new TextDecoder("utf-8", { fatal: true }),
	latin = new TextDecoder("windows-1252")
const MAX_ENTRY_BYTES = 2 ** 31
const damaged = () => new Error("This ZIP file is damaged or incomplete")
const view = async (blob: Blob, start: number, end: number) =>
	new DataView(await blob.slice(start, end).arrayBuffer())

/** List a ZIP's files without unpacking it, for archives too large to hold in memory.
 * Each file is unpacked only when it is read.
 */
export async function listBlobArchive(blob: Blob): Promise<BlobArchiveEntry[]> {
	const tail = await view(blob, Math.max(0, blob.size - 65557), blob.size)
	let end = tail.byteLength - 22
	while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) {
		end--
	}
	if (end < 0) {
		throw damaged()
	}
	const count = tail.getUint16(end + 10, true),
		size = tail.getUint32(end + 12, true),
		start = tail.getUint32(end + 16, true)
	const directory = await view(blob, start, start + size)
	const entries: BlobArchiveEntry[] = []
	for (let i = 0, at = 0; i < count; i++) {
		if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== 0x02014b50) {
			throw damaged()
		}
		const method = directory.getUint16(at + 10, true),
			packed = directory.getUint32(at + 20, true),
			full = directory.getUint32(at + 24, true),
			nameSize = directory.getUint16(at + 28, true),
			skip = directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true),
			local = directory.getUint32(at + 42, true)
		if (at + 46 + nameSize > directory.byteLength) {
			throw damaged()
		}
		const raw = new Uint8Array(directory.buffer, at + 46, nameSize)
		let name: string
		try {
			name = utf8.decode(raw)
		} catch {
			name = latin.decode(raw)
		}
		at += 46 + nameSize + skip
		if (/[\\/]$/.test(name)) {
			continue
		}
		entries.push({
			name,
			async read() {
				if (full > MAX_ENTRY_BYTES || (method !== 0 && method !== 8)) {
					throw new Error(`Cannot unpack ${name}`)
				}
				const head = await view(blob, local, local + 30)
				if (head.byteLength < 30) {
					throw damaged()
				}
				const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true)
				const body = blob.slice(from, from + packed)
				const data = method
					? await new Response(
							body.stream().pipeThrough(new DecompressionStream("deflate-raw"))
						).blob()
					: body
				if (data.size !== full) {
					throw new Error(`Cannot unpack ${name}`)
				}
				return new File([data], name.split(/[\\/]/).pop()!)
			}
		})
	}
	return entries
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
	for (let k = 0; k < 8; k++) {
		n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
	}
	return n
})
function checksum(bytes: Uint8Array): number {
	let sum = -1
	for (const byte of bytes) {
		sum = TABLE[(sum ^ byte) & 255] ^ (sum >>> 8)
	}
	return ~sum >>> 0
}
const MAX_ARCHIVE_BYTES = 2 ** 32 - 2 ** 20

/** Write a ZIP without compressing it: audio hardly shrinks */
export async function createBlobArchive(
	entries: { name: string; data: BlobPart }[]
): Promise<Blob> {
	const parts: BlobPart[] = [],
		list: BlobPart[] = []
	let at = 0
	for (const { name, data } of entries) {
		const blob = new Blob([data]),
			title = new TextEncoder().encode(name)
		const sum = checksum(new Uint8Array(await blob.arrayBuffer()))
		if (at + blob.size > MAX_ARCHIVE_BYTES) {
			throw new Error("This is over 4 GB, too large for a ZIP file")
		}
		// Shared by both headers: version, UTF-8 names, stored, a fixed date, sizes
		const common = new DataView(new ArrayBuffer(26))
		common.setUint16(0, 20, true)
		common.setUint16(2, 0x800, true)
		common.setUint16(8, 0x21, true)
		common.setUint32(10, sum, true)
		common.setUint32(14, blob.size, true)
		common.setUint32(18, blob.size, true)
		common.setUint16(22, title.length, true)
		parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), common.buffer, title, blob)
		const rest = new DataView(new ArrayBuffer(14))
		rest.setUint32(10, at, true)
		list.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common.buffer, rest.buffer, title)
		at += 30 + title.length + blob.size
	}
	const directory = new Blob(list)
	const end = new DataView(new ArrayBuffer(22))
	end.setUint32(0, 0x06054b50, true)
	end.setUint16(8, entries.length, true)
	end.setUint16(10, entries.length, true)
	end.setUint32(12, directory.size, true)
	end.setUint32(16, at, true)
	return new Blob([...parts, directory, end.buffer], { type: "application/zip" })
}
