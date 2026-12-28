/** A long recording kept as equal pieces, each of which may decode a little long */
export interface SegmentedAudio {
	segments: Blob[]
	/** Length of every piece but the last */
	seconds: number
	duration: number
}
/** What a clip's media is played from */
export type ArrangementAudio = Blob | SegmentedAudio

/** Decode one file. The buffer may be at any sample rate. */
export type DecodeAudio = (context: BaseAudioContext, bytes: ArrayBuffer) => Promise<AudioBuffer>

export const decodeNatively: DecodeAudio = (context, bytes) => context.decodeAudioData(bytes)

export function toAudioBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer {
	const buffer = new AudioBuffer({
		numberOfChannels: channels.length,
		length: channels[0].length,
		sampleRate
	})
	for (const [index, data] of channels.entries()) {
		buffer.copyToChannel(data as Float32Array<ArrayBuffer>, index)
	}
	return buffer
}

async function resample(buffer: AudioBuffer, sampleRate: number): Promise<AudioBuffer> {
	if (buffer.sampleRate === sampleRate) {
		return buffer
	}
	const context = new OfflineAudioContext(
		buffer.numberOfChannels,
		Math.max(1, Math.ceil(buffer.duration * sampleRate)),
		sampleRate
	)
	const source = context.createBufferSource()
	source.buffer = buffer
	source.connect(context.destination)
	source.start()
	return context.startRendering()
}

/** Decode audio at a sample rate, joining it first if it was kept in pieces */
export async function decodeArrangementAudio(
	audio: ArrangementAudio,
	sampleRate: number,
	decode: DecodeAudio = decodeNatively
): Promise<AudioBuffer> {
	const context = new OfflineAudioContext(2, 1, sampleRate)
	const read = async (blob: Blob) =>
		resample(await decode(context, await blob.arrayBuffer()), sampleRate)
	if (audio instanceof Blob) {
		return read(audio)
	}
	const { segments, seconds, duration } = audio
	const size = Math.round(seconds * sampleRate)
	const channels = [0, 1].map(
		() => new Float32Array(Math.max(1, Math.ceil(duration * sampleRate)))
	)
	let next = 0
	const work = async () => {
		while (next < segments.length) {
			const index = next++
			const part = await read(segments[index])
			const from = Math.round(index * seconds * sampleRate)
			const count = Math.min(part.length, size, channels[0].length - from)
			for (const [channel, data] of channels.entries()) {
				if (count > 0) {
					const source = Math.min(channel, part.numberOfChannels - 1)
					data.set(part.getChannelData(source).subarray(0, count), from)
				}
			}
		}
	}
	await Promise.all([work(), work(), work(), work()])
	return toAudioBuffer(channels, sampleRate)
}
