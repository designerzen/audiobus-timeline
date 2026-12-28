/** Files dropped on the page, including those in folders, which keep their paths */
export async function droppedFiles(transfer: DataTransfer): Promise<File[]> {
	const found: File[] = []
	const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
		if (entry.isFile) {
			const file = await new Promise<File>((resolve, reject) =>
				(entry as FileSystemFileEntry).file(resolve, reject)
			)
			Object.defineProperty(file, "webkitRelativePath", { value: path + file.name })
			found.push(file)
			return
		}
		const reader = (entry as FileSystemDirectoryEntry).createReader()
		for (;;) {
			const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
				reader.readEntries(resolve, reject)
			)
			if (!batch.length) {
				return
			}
			for (const child of batch) {
				await walk(child, `${path}${entry.name}/`)
			}
		}
	}
	// The list empties after the first wait, so collect everything now
	const files = [...transfer.files]
	const entries = [...transfer.items]
		.map((item) => item.webkitGetAsEntry?.())
		.filter((entry) => entry !== null && entry !== undefined)
	if (!entries.length) {
		return files
	}
	for (const entry of entries) {
		await walk(entry, "")
	}
	return found
}

export function download(file: File): void {
	const link = document.createElement("a")
	link.href = URL.createObjectURL(file)
	link.download = file.name
	link.click()
	setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
