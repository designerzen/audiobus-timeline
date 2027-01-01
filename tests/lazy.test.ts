import { readFileSync } from "node:fs"
import { expect, it } from "vitest"

/** Every module of this package that loads with another, before anything asks for more */
function loadedWith(entry: string): string[] {
	const root = new URL("../", import.meta.url)
	const seen = new Set<string>(),
		waiting = [new URL(entry, root).href]
	for (const url of waiting) {
		if (seen.has(url)) {
			continue
		}
		seen.add(url)
		const code = readFileSync(new URL(url), "utf8")
		for (const [, only, path] of code.matchAll(
			/^(?:import|export)(\s+type\b)?(?:[^"'()=]*?\sfrom)?\s*["'](\.[^"']+)["']/gm
		)) {
			if (!only) {
				waiting.push(new URL(path, url).href)
			}
		}
	}
	return [...seen].map((url) => url.slice(root.href.length)).sort()
}
const FORMATS =
	/acid|reaper|mix-file|dawproject|lists|archive|open-project|export-files|src\/render\.ts|src\/wav\.ts|audio-length/

it("loads no file format with the player, its panel or the package", () => {
	expect(loadedWith("src/output-timeline.ts")).toContain("src/player.ts")
	for (const entry of ["index.ts", "src/output-timeline.ts", "src/gui/timeline-gui.ts"]) {
		const extra = entry === "index.ts" ? ["src/render.ts"] : []
		expect(loadedWith(entry).filter((path) => FORMATS.test(path))).toEqual(extra)
	}
})
it("loads no editing with the player", () => {
	expect(loadedWith("src/output-timeline.ts").join()).not.toMatch(/editing|gui/)
})
it("loads one format at a time", () => {
	expect(loadedWith("src/import.ts")).toEqual(["src/import.ts"])
	expect(loadedWith("src/acid/import.ts").join()).not.toMatch(/reaper|mix-file/)
	expect(loadedWith("src/reaper/import.ts").join()).not.toMatch(/acid|mix-file/)
	expect(loadedWith("src/export-files.ts").join()).not.toMatch(
		/acid|reaper|mix-file|dawproject|lists/
	)
})
