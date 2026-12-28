# The ACID project format

What [acid-project.ts](acid-project.ts) reads from an `.acd`. Sony never documented it. These notes come from comparing real projects from ACID 3, ACID 5 and ACID 7, starting from the field list in [ACID2REAPER](https://github.com/gorfednet/ACID2REAPER) (MIT). No ACID 6 project was to hand; its neighbours on both sides use the records below. ACID 1 and 2 used a different RIFF format, which is not read.

## Container

Like Wave64: each chunk is a 16-byte GUID, then a 64-bit size that includes the 24-byte header, padded to 8 bytes. A `list` chunk (`7473696c-912f…`) holds a form GUID, then more chunks. Everything is little-endian. Chunks are named below by the start of their GUID, and offsets are from the start of a chunk's data.

Positions are in ticks of the project's PPQ unless noted. "100 ns" is Windows time: ten million a second.

## Project

| Chunk | Fields |
| --- | --- |
| `946739be` timebase | PPQ u32@4, microseconds a beat u32@8, key u32@12 (a MIDI note, 127 for none), time signature u16@16 (denominator) and u16@18 (numerator) |
| `55165207` tempo point | 100 ns time u64@8, tick u64@16, microseconds a beat u32@24, curve i32@28. ACID writes a drawn ramp out as many short steps |
| `fb556671` section | start @8, length @16, name size u32@0x20, name @0x30 |
| `abf76256` marker | tick @8, name size u32@0x20, name @0x28 |
| `bb0bfbd0` folder | name size u32@24, name @28, then a list of its tracks |
| `4d9c952b` track reference | track ID u32@16. The order of these is the order on screen |
| `71234f1d` info | `INAM` title, `IART` artist and so on |

## Track

| Chunk | Fields |
| --- | --- |
| `4d6c0749` track | header size u32@0 (0x38, or 0x40 in ACID 3), ID @0x18. New: name size @0x1c, pitch f32@0x20 in semitones, name @0x38. ACID 3: name size @0x24, pitch @0x28, strings @0x40 |
| `69d46c27` mix | volume f32@0x0c (linear), pan f32@0x10 |
| `bf0a0344` media | path, then type u32 (0 loop, 1 one-shot, 2 taken to be beatmapped) and length in 100 ns |
| `5c538752` media properties | a copy of the file's `acid` chunk: flags u32@8 (1 one-shot, 2 has a root note), root u16@12, beats u32@20, tempo f32@28 |
| `84701b5c` envelope | type u32@8 (0 volume, 1 pan), default f32@20, point count u32@24, then tick u64, value f32 and curve u32 for each: the first @0x20, others at 0x50 + 24i |

## Event

`168d206a`, one for each clip.

| Offset | Field |
| --- | --- |
| 0 | header size u32: 0x50, or 0x48 in ACID 3 |
| 8 | flags u32. 0x20 is reversed |
| 0x10 | position i64 |
| 0x18 | length i64. **In 100 ns for a one-shot**, in ticks otherwise |
| 0x20 | offset into the file, 100 ns of the file's own time. From the end if reversed |
| 0x28 | pitch f64, semitones |
| 0x48 | which of the track's files, u32 (new header only) |
| header + 8, + 16 | fade in and fade out, ticks |
| header + 24 | gain f32 |
| header + 32, + 36 | fade curves i32: 1 straight, 2 fast, −2 slow, 4 smooth, 0 hold |

## Behaviour

- A loop's speed comes from its beat count and length. The tempo stored beside them can be wrong.
- A loop with a root note is moved to the project key, then by the track's and the event's pitch.
- Files bounced from a song carry its tempo and key, which is how the key field was confirmed.

## Not known

- Where mute and solo are kept. No sample had a muted track, so every track is imported unmuted.
- Which way ACID moves a loop to reach the key. The nearest way is assumed: five semitones down to six up.
- Beatmapped files (type 2): no sample used one.
- Effects, buses and MIDI are not read. MIDI tracks are counted in the import's notes.
