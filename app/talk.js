// Talking with an AI while it works. What people say during a task joins it, and
// what the AI says is spoken as soon as a sentence is whole.
const { Subscription } = require("./codex");
const { spokenStop } = require("./languages");

const talkRules =
  "You and the user are talking while you work. In the same reply as each desktop call, first write one short, natural sentence about what you're doing. It is read out loud, so no markdown, lists or coordinates. If the user only wants to chat or asks something, answer in one or two sentences without using the tool. Finish with one short sentence.";
const quickRules =
  "Be quick. Put everything that fits in one call, such as a click on a field followed by typing. In one call, never put a click after another click, typing, key press, scroll or app launch: it needs a new screenshot.";

// A click has to be chosen on the screen it lands on. Gemini often plans one
// more after typing. Run what comes before it, then let it look again.
const still = ["wait", "move", "label", "box", "line", "zoom"];
function untilNextLook(steps) {
  if (!Array.isArray(steps)) return steps;
  let changed = false;
  for (const [i, step] of steps.entries()) {
    const action = String(step?.action);
    if (changed && action.includes("click")) return steps.slice(0, i);
    changed ||= !still.includes(action);
  }
  return steps;
}

// Splits streamed text into sentences, so each is spoken as soon as it's whole.
class Talker {
  constructor(say) {
    this.say = say;
    this.text = "";
  }
  add(delta) {
    this.text += delta;
    let end;
    while ((end = /[.!?…](?=\s)|\n/.exec(this.text))) {
      this.speak(this.text.slice(0, end.index + 1));
      this.text = this.text.slice(end.index + 1);
    }
  }
  flush() {
    this.speak(this.text);
    this.text = "";
  }
  speak(text) {
    const words = text
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[*_`#>|~]+/g, "")
      .replace(/^\s*[-•]\s+/, "")
      .trim();
    if (/[\p{L}\p{N}]/u.test(words)) this.say?.(words.slice(0, 400));
  }
}

// The screen moved on between the picture and the step. Nothing is wrong, so
// let it look again. The person taking over is different, and still stops it.
const outdated =
  /^(?:Paused · (?:Waiting for a new screen|The target changed|The pointer moved|Click the window)|Display changed)/;

class Conversation extends Subscription {
  constructor(key, callbacks, Transport) {
    // Sound always becomes text on this computer.
    super(key, { ...callbacks, localVoice: true }, Transport);
    this.notes = [];
    this.talker = new Talker(this.say);
    const send = this.server.send.bind(this.server);
    this.server.send = (msg) => send(this.answered(msg));
    const { start, submit } = this.speech;
    // Talking to it while it works is a conversation, not an interruption.
    this.speech.start = () => {
      if (!this.working) start();
    };
    this.speech.submit = (audio, pending) => {
      if (!this.working) return submit(audio, pending);
      this.overhear(audio, pending).catch(() => {});
    };
    const { done } = this;
    this.done = (message) => {
      this.working = false;
      const said = this.takeNotes();
      if (!said) return done(message);
      this.ask(said).catch((e) => this.fail(e.message));
    };
  }
  lookAgain({ view }) {
    const act = view.act.bind(view);
    let slips = 0;
    view.act = async (steps) => {
      try {
        const result = await act(steps);
        slips = 0;
        return result;
      } catch (error) {
        if (!outdated.test(error.message) || ++slips > 3) throw error;
        return "The screen changed before this step, so it may not have run. Nothing is wrong. Look at the new screen and continue the task from there.";
      }
    };
  }
  // Adds what happened meanwhile to the result the model is waiting for.
  answered(msg) {
    if (!msg.result?.success) return msg;
    const news = [];
    const said = this.takeNotes();
    if (said)
      news.push(
        `While you worked, the user said: ${JSON.stringify(said)}. Answer that in one short sentence, then continue or adapt the task.`,
      );
    if (this.trimmed?.id === msg.id)
      news.push(
        `Only the first ${this.trimmed.ran} step(s) ran. The screen changed, so look at the new screenshot, then send the remaining steps with fresh positions.`,
      );
    this.trimmed = null;
    const contentItems = [
      ...news.map((text) => ({ type: "inputText", text })),
      ...(msg.result.contentItems || []),
    ];
    return { ...msg, result: { ...msg.result, contentItems } };
  }
  takeNotes() {
    return this.notes.splice(0).join(" ");
  }
  async overhear(audio, pending) {
    const g = this.generation;
    const { signal } = pending?.controller ?? new AbortController();
    const text = await this.speech.transcript(audio, signal, pending);
    if (!text || this.closed || g !== this.generation) return;
    this.partial?.(text);
    // Stop can't wait for the next step.
    if (spokenStop(text)) return this.workflow?.(text);
    this.notes.push(text);
    // It finished while Whisper was still writing this down.
    if (!this.working) this.ask(this.takeNotes()).catch(() => {});
  }
  async ask(text, audio, pending) {
    const g = this.generation;
    this.working = true;
    try {
      await super.ask(text, audio, pending);
      if (g === this.generation && this.current) this.lookAgain(this.current);
    } finally {
      // Nothing was sent, such as after a quick command or silence.
      if (g === this.generation && !this.current) this.working = false;
    }
  }
  async receive(msg) {
    const mine = this.current && msg.params?.turnId === this.current.id;
    if (mine && msg.method === "item/agentMessage/delta")
      this.talker.add(msg.params.delta);
    if (mine && msg.method === "item/tool/call") {
      const args = msg.params.arguments;
      const steps = untilNextLook(args?.steps);
      if (steps !== args?.steps) {
        this.trimmed = { id: msg.id, ran: steps.length };
        msg = {
          ...msg,
          params: { ...msg.params, arguments: { ...args, steps } },
        };
      }
      this.talker.flush();
      // What it said before a step isn't part of the final answer.
      this.current.reply = "";
    }
    if (mine && msg.method === "turn/completed") this.talker.flush();
    return super.receive(msg);
  }
  interrupt() {
    this.working = false;
    this.notes = [];
    if (this.talker) this.talker.text = "";
    this.hush?.();
    super.interrupt();
  }
  close() {
    this.working = false;
    this.notes = [];
    super.close();
  }
}

// ChatGPT, through the Codex CLI. Its own start already knows the tool.
class ChatGptAccount extends Conversation {
  async start() {
    this.preferences = [quickRules, talkRules, this.preferences]
      .filter(Boolean)
      .join("\n");
    return super.start();
  }
}
module.exports = {
  Conversation,
  ChatGptAccount,
  Talker,
  untilNextLook,
  talkRules,
  quickRules,
};
