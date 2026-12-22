// Talking with an AI while it works. What people say during a task joins it, and
// what the AI says is spoken as soon as a sentence is whole.
const { Subscription } = require("./codex");
const { spokenStop } = require("./languages");
const { desktopTool } = require("./zoom");

const talkRules =
  "You and the user are talking while you work. In the same reply as each desktop call, first write one short, natural sentence about what you're doing. It is read out loud, so no markdown, lists or coordinates. If the user only wants to chat or asks something, answer in one or two sentences without using the tool. Finish with one sentence of at most ten words.";
const quickRules =
  "Speed matters most. Send the whole task in ONE call. The first click may be anywhere you see in the picture, such as a text field. In every later click also give control, the exact text on that button, tab or link: Geeksky finds it by that name and checks the screen before clicking, so you don't need to look in between. Example for filling one field and saving: click the field, type, click Save with control \"Save\", all in the same call. Only make a second call when a later click has no text on it, or depends on something that isn't on screen yet.";
// The screen tool, with a name for the controls that are clicked later.
function namedTool(tool) {
  const named = structuredClone(tool);
  named.parameters.properties.steps.items.properties.control = {
    type: "string",
    description:
      "Only for click. The exact visible text of the button, tab or link.",
  };
  return named;
}

// A click has to be chosen on the screen it lands on. Split a plan where an
// earlier step may have changed the screen under the next click.
const still = ["wait", "move", "label", "box", "line", "zoom"];
function stages(steps) {
  const parts = [[]];
  let changed = false;
  for (const step of steps) {
    const action = String(step?.action);
    if (changed && action.includes("click")) {
      parts.push([]);
      changed = false;
    }
    parts.at(-1).push(step);
    changed ||= !still.includes(action);
  }
  return parts;
}
// The controls Geeksky listed with a picture, as [role, label, x, y].
function listed(hint) {
  const start = hint?.indexOf("[[") ?? -1;
  if (start < 0) return [];
  try {
    return JSON.parse(hint.slice(start));
  } catch {
    return [];
  }
}
// Where the control the model meant is now. Only one with the same role and
// name counts, and only if it was the only one before too.
function moved(step, before, now, name) {
  if (step.action !== "click") return null;
  // The AI said which one it means. Exactly one has to have that name.
  const wanted = name?.trim().toLowerCase();
  if (wanted) {
    const named = now.filter((c) => c[1].trim().toLowerCase() === wanted);
    if (named.length === 1) return { ...step, x: named[0][2], y: named[0][3] };
    if (named.length) return null;
  }
  const [role, label] =
    before.find(
      ([, , x, y]) => Math.abs(x - step.x) <= 2 && Math.abs(y - step.y) <= 2,
    ) || [];
  if (!label) return null;
  const same = (list) => list.filter((c) => c[0] === role && c[1] === label);
  const [match, ...others] = same(now);
  if (!match || others.length || same(before).length !== 1) return null;
  return { ...step, x: match[2], y: match[3] };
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
// let it look again. So it does after the person used the mouse or keyboard in
// the middle of a step, for longer, because they keep working. Stop still ends it.
const outdated =
  /^(?:Paused · (?:Waiting for a new screen|The target changed|The pointer moved|Click the window)|Display changed)/;

const theirs = /^Paused · You took control/;

class Conversation extends Subscription {
  constructor(key, callbacks, Transport) {
    // Sound always becomes text on this computer.
    super(key, { ...callbacks, localVoice: true }, Transport);
    const { observe } = this;
    if (observe)
      this.observe = async (...args) => {
        const hint = await observe(...args);
        this.controls = listed(hint);
        return hint;
      };
    this.controls = [];
    // What someone adds after this pause still joins the task, so the first
    // words don't have to wait for it.
    this.speech.thinking = 32;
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
  lookAgain(turn) {
    const { view } = turn;
    const act = view.act.bind(view);
    let slips = 0,
      turns = 0;
    // Runs a whole plan without going back to the AI. Before each further
    // click, look again here and find the same control by name.
    const run = async (steps) => {
      const [first, ...rest] = stages(steps);
      let before = this.controls;
      let result = await act(first);
      let ran = first.length;
      const names = this.names || [];
      for (const part of rest) {
        const shot = await view.read(() => this.current === turn);
        if (!shot) throw Error("Cancelled");
        const click = moved(part[0], before, this.controls, names[ran]);
        if (!click)
          return `Only the first ${ran} step(s) ran, because the next control isn't in the list now. Look at the new screen, then send the remaining steps.`;
        before = this.controls;
        this.arm();
        result = (await act([click, ...part.slice(1)])) || result;
        ran += part.length;
      }
      return result;
    };
    view.act = async (steps) => {
      try {
        const result = await run(steps);
        slips = turns = 0;
        return result;
      } catch (error) {
        if (theirs.test(error.message)) {
          if (++turns > 12) throw error;
          return "The user is also using the computer and did something during a step, so it and later ones may have run only in part. This is fine. Look at the new screen and continue the task from there. Before typing, click the field again.";
        }
        if (!outdated.test(error.message) || ++slips > 3) throw error;
        if (error.message.startsWith("Paused · Click the window"))
          return "The user is typing in another window, so the keys were not sent. Click the field or window you need in the picture first, then type, all in one call.";
        return "The screen changed before a step, so it and later ones may not have run. Nothing is wrong. Look at the new screen and continue the task from there.";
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
      if (Array.isArray(args?.steps)) {
        // Only for finding the control again. The desktop doesn't know it.
        this.names = args.steps.map((s) =>
          typeof s?.control === "string" ? s.control.slice(0, 200) : "",
        );
        const steps = args.steps.map((s) => {
          if (!s || typeof s !== "object") return s;
          const { control, ...step } = s;
          return step;
        });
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
  tool() {
    return namedTool(desktopTool({ zoom: this.zoom }));
  }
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
  stages,
  moved,
  listed,
  talkRules,
  quickRules,
  namedTool,
};
