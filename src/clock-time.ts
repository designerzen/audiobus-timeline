export const two = (value: number) => String(value).padStart(2, "0")
export function clockTime(seconds: number): string {
	const total = Math.floor(seconds + 1e-6)
	const minutes = Math.floor(total / 60),
		hours = Math.floor(minutes / 60)
	return `${hours ? `${hours}:${two(minutes % 60)}` : minutes}:${two(total % 60)}`
}
