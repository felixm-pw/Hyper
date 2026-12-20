// Chromium records Opus in WebM. Copy the compressed packets into Ogg locally
// without decoding, re-encoding or sending microphone data to a converter.
import {
  BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink,
  Input, OggOutputFormat, Output, WEBM,
} from "mediabunny";

export async function toOgg(blob: Blob) {
  const input = new Input({ formats: [WEBM], source: new BlobSource(blob) });
  try {
    const track = await input.getPrimaryAudioTrack();
    const decoderConfig = await track?.getDecoderConfig();
    if (!track || decoderConfig?.codec !== "opus") throw Error("Expected an Opus voice recording");
    const target = new BufferTarget();
    const output = new Output({ format: new OggOutputFormat(), target });
    const audio = new EncodedAudioPacketSource("opus");
    output.addAudioTrack(audio);
    await output.start();
    let first = true;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      await audio.add(packet, first ? { decoderConfig } : undefined);
      first = false;
    }
    if (first) throw Error("The voice recording is empty");
    await output.finalize();
    return new Blob([target.buffer!], { type: "audio/ogg" });
  } finally {
    input.dispose();
  }
}
