const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Voices } = require("../app/voices");
const { spokenText } = require("../app/voice-text");
const { setOption } = require("../app/options");

function fixture(t, options = {}) {
  const folder = fs.mkdtempSync(join(tmpdir(), "geeksky-voice-"));
  const children = [];
  const voices = new Voices({
    folder,
    fork: () => {
      const child = new EventEmitter();
      child.sent = [];
      child.postMessage = (msg) => child.sent.push(msg);
      child.kill = () => {};
      children.push(child);
      return child;
    },
    ...options,
  });
  t.after(() => {
    voices.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return { voices, children };
}

test("without the download, the system's voice speaks", async (t) => {
  const { voices, children } = fixture(t);
  assert.equal(await voices.speak("oi", "M3", "pt-BR"), undefined);
  assert.equal(children.length, 0);
});

test("each sentence gets its own sound, in the chosen voice", async (t) => {
  const { voices, children } = fixture(t);
  voices.complete = () => true;
  const first = voices.speak("um", "F2", "pt-BR");
  const second = voices.speak("dois", "../../x", "pt-BR");
  const [child] = children;
  assert.deepEqual(child.sent[0].options, { name: "F2", lang: "pt" });
  assert.equal(child.sent[1].options.name, "M3");
  child.emit("message", { id: 2, audio: "b" });
  child.emit("message", { id: 1, audio: "a" });
  assert.deepEqual(await Promise.all([first, second]), ["a", "b"]);
  assert.equal(await voices.speak("oi", "M3", "auto"), undefined);
});

test("a voice that can't run here hands over to the system's voice", async (t) => {
  const { voices, children } = fixture(t);
  voices.complete = () => true;
  const waiting = voices.speak("um", "M3", "pt");
  children[0].emit("exit", 1);
  assert.equal(await waiting, undefined);
  assert.equal(await voices.speak("dois", "M3", "pt"), undefined);
  assert.equal(children.length, 1);
});

test("a failed download is reported and can be tried again", async (t) => {
  const states = [];
  const { voices } = fixture(t, {
    changed: (state) => states.push(state),
    request: async () => new Response("", { status: 503 }),
  });
  await voices.get();
  assert.equal(states.at(-1).failed, true);
  assert.equal(voices.state().ready, false);
  assert.ok(voices.get());
});

test("written text is prepared for speech", () => {
  assert.equal(
    spokenText("Oi, sou o Geeksky 🚀", "pt"),
    "<pt>Oi, sou o guik iscái.</pt>".normalize("NFKD"),
  );
  assert.equal(spokenText("subiu 20%", "pt"), "<pt>subiu 20 por cento.</pt>");
});

test("only known voices can be saved", () => {
  assert.equal(setOption({}, "voiceName", "F1").voiceName, "F1");
  assert.equal(setOption({}, "voiceName", "system").voiceName, "system");
  assert.throws(() => setOption({}, "voiceName", "../x"));
});
