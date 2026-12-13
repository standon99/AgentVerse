// Ogg Vorbis to samples in plain Node: a WebAssembly decoder, so no native build and no external
// program. iOS cannot decode Vorbis itself, so the pipeline turns the recordings into WAV or MP3.
import { OggVorbisDecoder } from '@wasm-audio-decoders/ogg-vorbis';

/** Sample rate and one Float32Array per channel (-1 to 1) from the bytes of a whole Ogg Vorbis file. */
export async function decodeVorbis(bytes) {
  const decoder = new OggVorbisDecoder();
  try {
    await decoder.ready;
    const { channelData, sampleRate, samplesDecoded, errors } = await decoder.decodeFile(new Uint8Array(bytes));
    if (errors.length || !samplesDecoded) throw new Error(`not a readable Ogg Vorbis file${errors.length ? `: ${errors[0].message}` : ''}`);
    return { rate: sampleRate, channels: channelData };
  } finally {
    decoder.free();
  }
}
