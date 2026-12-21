// Turns text into speech with Supertonic 3, in a process of its own.
// Ported from Supertone's Node example (MIT, github.com/supertone-inc/supertonic).
const fs = require("node:fs");
const { join } = require("node:path");
const ort = require("onnxruntime-node");
const { spokenText } = require("./voice-text");

const floats = (data, dims) => new ort.Tensor("float32", data, dims);

class Voice {
  static async load(folder) {
    const read = (name) =>
      JSON.parse(fs.readFileSync(join(folder, "onnx", name), "utf8"));
    const open = (name) =>
      ort.InferenceSession.create(join(folder, "onnx", name + ".onnx"));
    const voice = new Voice();
    voice.folder = folder;
    voice.styles = new Map();
    voice.config = read("tts.json");
    voice.index = read("unicode_indexer.json");
    [voice.duration, voice.encoder, voice.estimator, voice.vocoder] =
      await Promise.all(
        [
          "duration_predictor",
          "text_encoder",
          "vector_estimator",
          "vocoder",
        ].map(open),
      );
    return voice;
  }
  style(name) {
    if (!this.styles.has(name)) {
      const data = JSON.parse(
        fs.readFileSync(join(this.folder, "voice_styles", name + ".json")),
      );
      const tensor = (part) =>
        floats(Float32Array.from(part.data.flat(Infinity)), part.dims);
      this.styles.set(name, {
        ttl: tensor(data.style_ttl),
        dp: tensor(data.style_dp),
      });
    }
    return this.styles.get(name);
  }
  async speak(text, { name, lang, steps = 6, speed = 1.08 }) {
    const { ae, ttl } = this.config;
    const style = this.style(name);
    const written = spokenText(text, lang);
    const ids = BigInt64Array.from(
      Array.from({ length: written.length }, (_, i) =>
        BigInt(this.index[written.charCodeAt(i)] ?? -1),
      ).filter((id) => id >= 0n),
    );
    const text_ids = new ort.Tensor("int64", ids, [1, ids.length]);
    const text_mask = floats(new Float32Array(ids.length).fill(1), [
      1,
      1,
      ids.length,
    ]);
    const { duration } = await this.duration.run({
      text_ids,
      style_dp: style.dp,
      text_mask,
    });
    const samples = Math.floor((duration.data[0] / speed) * ae.sample_rate);
    const { text_emb } = await this.encoder.run({
      text_ids,
      style_ttl: style.ttl,
      text_mask,
    });
    const chunk = ae.base_chunk_size * ttl.chunk_compress_factor;
    const length = Math.ceil(samples / chunk);
    const depth = ttl.latent_dim * ttl.chunk_compress_factor;
    let latent = new Float32Array(depth * length);
    for (let i = 0; i < latent.length; i++)
      latent[i] =
        Math.sqrt(-2 * Math.log(Math.max(1e-10, Math.random()))) *
        Math.cos(2 * Math.PI * Math.random());
    const shape = [1, depth, length];
    const latent_mask = floats(new Float32Array(length).fill(1), [
      1,
      1,
      length,
    ]);
    for (let step = 0; step < steps; step++) {
      const { denoised_latent } = await this.estimator.run({
        noisy_latent: floats(latent, shape),
        text_emb,
        style_ttl: style.ttl,
        text_mask,
        latent_mask,
        total_step: floats(Float32Array.of(steps), [1]),
        current_step: floats(Float32Array.of(step), [1]),
      });
      latent = denoised_latent.data;
    }
    const { wav_tts } = await this.vocoder.run({
      latent: floats(latent, shape),
    });
    return wave(wav_tts.data.subarray(0, samples), ae.sample_rate);
  }
}
function wave(data, rate) {
  const out = Buffer.alloc(44 + data.length * 2);
  out.write("RIFF");
  out.writeUInt32LE(out.length - 8, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(data.length * 2, 40);
  for (let i = 0; i < data.length; i++)
    out.writeInt16LE(
      Math.round(Math.max(-1, Math.min(1, data[i])) * 32767),
      44 + i * 2,
    );
  return out;
}

if (process.parentPort) {
  const loading = Voice.load(process.argv[2]);
  loading.then(
    () => process.parentPort.postMessage({ ready: true }),
    () => process.exit(1),
  );
  // One sentence at a time, in order. Two at once would only slow both down.
  let last = Promise.resolve();
  process.parentPort.on("message", ({ data: { id, text, options } }) => {
    last = last.then(async () => {
      try {
        const voice = await loading;
        process.parentPort.postMessage({
          id,
          audio: await voice.speak(text, options),
        });
      } catch {
        process.parentPort.postMessage({ id });
      }
    });
  });
}
module.exports = { Voice };
