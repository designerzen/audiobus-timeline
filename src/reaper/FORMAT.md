# The REAPER project format

What [read.ts](read.ts) reads from an `.rpp` and [write.ts](write.ts) puts in one. The file is text: chunks from `<TAG` to `>`, and lines of fields split by spaces, quoted with `"`, `'` or `` ` ``. Lines that start with `|` are notes and are not split.

REAPER's own [state chunk notes](https://github.com/ReaTeam/Doc/blob/master/State%20Chunk%20Definitions) name most fields. They do not say how fades, envelopes and stretch markers sound, so those were measured: projects with one of everything were rendered by REAPER 7.86 and compared with the arrangement read from them.

## Project

| Line | Read as |
| --- | --- |
| `TEMPO` | BPM, then the meter |
| `<TEMPOENVEX` `PT` | time, BPM, shape (0 ramps to the next point, 1 holds), then a meter as denominator × 65536 + numerator |
| `MARKER` | number, time, name, flags. Bit 0 of the flags is a region, whose second line is its end. Regions and markers are numbered separately |
| `ITEMMIX` | what items on one track do where they overlap: 1 or absent, play together; 2, the later replaces the earlier unless they crossfade; 0, as 2, and also inside a longer item |
| `TIMELOCKMODE` | what items follow when the tempo changes: 0 time, 1 beats, 2 beats for their position only. `BEAT` on a track or item overrides it |
| `MASTER_VOLUME`, `<MASTERVOLENV2` | gain and pan of everything |

## Track

`VOLPAN`, `MUTESOLO` and the envelopes of a folder (`ISBUS 1`) act on the tracks inside it.

- A track's volume is its fader × `VOLENV` × `VOLENV2` × `VOLENV3` × `MUTEENV`, in every automation mode. An envelope with `ACT 0` does nothing.
- An envelope's pan is positive to the left, the opposite of `VOLPAN`.
- `FREEMODE 2` has lanes. `LANESOLO` is a bit for each that plays; without it, all do. An item's lane is its `YPOS` × the number of lanes.

## Item

| Line | Read as |
| --- | --- |
| `POSITION`, `LENGTH`, `MUTE`, `LOOP` | |
| `SOFFS` | seconds into the source, not scaled by the play rate. Negative is silence first |
| `PLAYRATE` | rate, whether pitch is kept, semitones |
| `VOLPAN` | item gain, take pan, take gain. A negative take gain is inverted |
| `TAKE SEL` | starts another take; the selected one plays |
| `<SOURCE SECTION` | part of another source. `MODE` bit 0 uses the whole file instead, and bit 1 reverses it. A reversed section's `STARTPOS` counts from the end of the file, so its length must be known |
| `SM` | stretch markers: position in the take (item time × play rate), position in the source, and an optional slope. The source moves at its normal rate outside them |

### Fades

`FADEIN` and `FADEOUT` are a shape, a length, an automatic crossfade's length (used instead when it is above zero), and a curvature from -1 to 1 as the sixth field. With `x` from 0 to 1, a fade in is:

| Shape | Without curvature | Bent towards |
| --- | --- | --- |
| 0 | x | x⁴ or 1-(1-x)⁴ |
| 1 | 1-(1-x)² | the same |
| 2 | x, so REAPER writes a curvature of 1 | x² or 1-(1-x)² |
| 3, 4 | x | x⁴ or 1-(1-x)⁴ |
| 5 | 3x²-2x³ | x⁴ or 1-(1-x)⁴ |
| 6 | a steeper S | the same |

A positive curvature bends towards the first. The bend is a straight mix by the size of the curvature. A fade out is the same from its end, with the curvature negated.

### Envelope points

`PT` is time, value, shape, and a bezier's tension as the eighth field.

| Shape | Between two points |
| --- | --- |
| 0 | straight |
| 1 | holds |
| 2 | 3x²-2x³ |
| 3 | 1-(1-x)³ |
| 4 | x³ |
| 5 | bezier with control points ((1+t)/2, (1-t)/2), within about 3% |

`VOLTYPE 1` values are gains, but move along REAPER's fader. That law was sampled at 33 points, listed in [curves.ts](curves.ts).

## Not the same

- Pan is a balance in REAPER. Here it is Web Audio's equal-power pan, which differs by up to about 3 dB on panned tracks.
- Fades use the nearest of an arrangement's six curves.
- Stretching uses another algorithm, so stretched audio is alike rather than identical, and hits can be some milliseconds apart: up to about 25 at a play rate of 0.4.
- Effects, sends, item envelopes, pan on items and folders, MIDI, channel modes, the project's play rate and later changes of meter are not read. The arrangement's warnings list those a project uses.
