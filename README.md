# audiobus-timeline

Plays whole audio arrangements on a timeline: Sony ACID and REAPER projects, and DJ mixes saved by awesomething's booth. In [HarmonEasy](https://github.com/designerzen/harmoneasy) it powers Audiobus's Timeline output, and it also works on any page without Audiobus.

- Opens ACID 3 to 7 projects (`.acd`, `.acd-zip`, `.acd-bak`), REAPER projects (`.rpp`, `.rpp-bak`), mixes (`.awmix`) and audio recordings.
- Shows every track, clip, envelope and section at its correct time, with zoom, seeking, section loops and track volume, mute and solo.
- Follows a host's transport. Projects with a fixed tempo can be stretched to the host's tempo without changing pitch.
- Exports a finished mix or stems (WAV), REAPER (`.rpp`, alone or in a ZIP with its audio), DAWproject, CUE, a tracklist, CSV and `.awmix`.

Plugins, sends and MIDI are not read. Whatever a project uses that is left out is listed when it opens. ACID projects can be read but not written.

What is known of each file format, and what is not, is in the notes on [ACID](src/acid/FORMAT.md) and [REAPER](src/reaper/FORMAT.md).

## In a page

```ts
import { defineTimelineElement } from "audiobus-timeline/element"

defineTimelineElement()
```

```html
<audiobus-timeline></audiobus-timeline>
```

People can drop files or folders on it. To open them from code, call `element.open(files)`.

An `.acd` or `.rpp` holds no audio, so open it with the files it uses. They are matched by name. An `.acd-zip`, an `.awmix` or a ZIP of a REAPER project holds its own.

## As an Audiobus output

```ts
import { OutputTimeline } from "audiobus-timeline"

const audioContext = new AudioContext()
const timeline = new OutputTimeline({ audioContext, mixer: audioContext.destination })

await timeline.open([project, ...audioFiles])
document.body.append(await timeline.createGui())
```

- `onClockTick(tick)` plays in time with a transport that sends sixteenth notes, and `stopClock()` stops.
- `toggle()` and `seek(seconds)` play it without one.
- `options` holds the settings to save and pass back to the constructor. The project and its audio are kept in the browser's IndexedDB, so a restored output finds them again; pass `keep: false` to store nothing.
- `forget()` removes the project and the browser's copy of it.
- `destroy()` releases the output.

## Files without the player

```ts
import { importArrangement } from "audiobus-timeline/import"
import { exportArrangement } from "audiobus-timeline/export"
import { renderArrangement } from "audiobus-timeline/render"

const { arrangement, files } = await importArrangement(project, audioFiles)
// files[clip.media] is a clip's audio, or undefined if it was not among those passed in
```

Narrower imports are available under `/output`, `/element`, `/timeline`, `/player`, `/render`, `/arrangement`, `/archive`, `/import`, `/export`, `/mix-file`, `/acid`, `/reaper`, `/reaper-project`, `/reaper-arrangement`, `/dawproject`, `/lists` and `/view`. `/reaper` writes projects, `/reaper-arrangement` reads their audio, and `/reaper-project` parses their text into chunks. `/dawproject` and `/lists` write DAWprojects, cue sheets and tracklists.

The player depends on no file format. The code for each one is fetched the first time a file of that kind is opened or exported.

The package is TypeScript source, so use a bundler that resolves `new URL("./file", import.meta.url)`, such as Vite.

## Development

Requires Node.js 22.12 or later.

```sh
pnpm install
pnpm dev
pnpm type-check
pnpm test
pnpm test:rendered
pnpm build
```

`test:rendered` measures the sound in Chromium: loops against the transport's beats, tempo changes and section repeats.

## Licence

AGPL-3.0-or-later. Work by others is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
