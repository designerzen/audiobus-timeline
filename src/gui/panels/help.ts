import { make } from "../gadgets.ts"

const SECTIONS: [string, [string, string][]][] = [
	[
		"Pointer",
		[
			[
				"Drag a clip",
				"Move it, also between tracks. Ctrl copies it, and Shift leaves the grid"
			],
			["Drag a clip's side", "Trim or extend it"],
			["Drag the dot at a clip's top corner", "Fade. Double-click it for another curve"],
			["Alt and drag a clip", "Slip the audio inside it"],
			["Drag an empty part", "Select clips, or points in an automation lane"],
			["Double-click an automation lane", "Add a point. Double-click a point to delete it"],
			["Drag a line between points", "Move both up or down. Alt and click for another curve"],
			["Click or drag the ruler", "Play from there, or choose what repeats"],
			["Ctrl and wheel, or pinch", "Zoom. Alt and wheel changes the height of tracks"]
		]
	],
	[
		"Keys, with the lanes in focus",
		[
			["Space", "Play or pause"],
			["← →", "Move the playhead by the grid"],
			["↑ ↓", "Choose a track"],
			["[ ]", "Choose the clip before or after"],
			["Alt and arrows", "Move what is selected"],
			["S, M, A", "Split, add a marker, show automation"],
			["Ctrl and C, X, V, D", "Copy, cut, paste at the playhead, duplicate"],
			["Ctrl and Z, Y", "Undo, redo"],
			["Z, +, −", "Zoom to what is selected, in and out"],
			["Delete, Escape", "Delete what is selected, or select nothing"]
		]
	]
]

export function createHelp(): HTMLElement {
	const body = make("div", "at-help")
	for (const [title, lines] of SECTIONS) {
		const list = make("dl")
		for (const [what, does] of lines) {
			list.append(make("dt", "", what), make("dd", "", does))
		}
		body.append(make("section", "", make("h4", "at-heading", title), list))
	}
	return make("details", "at-notes", make("summary", "", "Editing by pointer and keyboard"), body)
}
