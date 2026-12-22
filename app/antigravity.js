// Gemini through the Google account signed in to the official Antigravity CLI.
// Geeksky never reads that sign-in. Antigravity runs unmodified over its own
// Agent Client Protocol and calls one MCP tool, "desktop", served from here.
const { spawn } = require("node:child_process");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join, delimiter } = require("node:path");
const { Subscription } = require("./codex");
const { desktopTool } = require("./zoom");
const { instructions } = require("./realtime");
const { takeProviderEnvironment } = require("./providers");
const { spokenStop } = require("./languages");

const missing =
  "Install the Antigravity CLI from Google first, then try again.";
const signIn = "Sign in with Google in Settings first.";
// Quickest first. The account decides which of these it offers.
const preferred = [
  "gemini-4-hydrogen-low",
  "gemini-helium-low",
  "gemini-4-hydrogen-medium",
  "gemini-helium-medium",
];

function command(env = process.env) {
  const win = process.platform === "win32";
  const name = win ? "agy.exe" : "agy";
  const folders = (env.PATH || env.Path || "").split(delimiter);
  if (win && env.LOCALAPPDATA) {
    // An app that was open during the install still has the old PATH.
    const winget = join(env.LOCALAPPDATA, "Microsoft", "WinGet");
    folders.push(join(winget, "Links"));
    try {
      for (const dir of fs.readdirSync(join(winget, "Packages")))
        if (dir.startsWith("Google.AntigravityCLI_"))
          folders.push(join(winget, "Packages", dir));
    } catch {
      // WinGet isn't in use here.
    }
  }
  for (const dir of folders.filter(Boolean))
    if (fs.existsSync(join(dir, name))) return join(dir, name);
  throw Error(missing);
}

// Google's own package, from Microsoft's catalog.
function install(launch = spawn) {
  return new Promise((resolve, reject) => {
    const failed = () => reject(Error(missing));
    const child = launch(
      "winget",
      [
        ...["install", "--id", "Google.AntigravityCLI", "--exact"],
        ...["--source", "winget", "--silent", "--disable-interactivity"],
        "--accept-package-agreements",
        "--accept-source-agreements",
      ],
      { windowsHide: true, stdio: "ignore", timeout: 600000 },
    );
    child.once("error", failed);
    child.once("exit", () => {
      try {
        command();
        resolve();
      } catch {
        failed();
      }
    });
  });
}

// Controls arrive as text with each picture. Their centers are enough to act.
const plain = (text) =>
  text.replace(
    / For a clear match in this image prefer click_control[\s\S]*?Never guess or reuse a ref\./,
    " Click a control at its center x and y.",
  );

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

// A loopback MCP server with one tool. Only a caller with this launch's token
// can use it, and a web page can't: it can't add the header without a
// preflight, which is refused.
class ToolServer {
  constructor(tool, call) {
    Object.assign(this, { tool, call });
    this.token = randomBytes(32).toString("base64url");
    this.http = createServer((req, res) => this.serve(req, res));
    // Someone may take a while to answer a review.
    this.http.requestTimeout = 0;
  }
  async listen() {
    await new Promise((resolve, reject) => {
      this.http.once("error", reject);
      this.http.listen(0, "127.0.0.1", resolve);
    });
    this.http.unref();
    return {
      type: "http",
      name: "geeksky",
      url: `http://127.0.0.1:${this.http.address().port}/mcp`,
      headers: [{ name: "Authorization", value: "Bearer " + this.token }],
    };
  }
  allowed(req) {
    const given = Buffer.from(req.headers.authorization || "");
    const wanted = Buffer.from("Bearer " + this.token);
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  }
  async serve(req, res) {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(body && JSON.stringify(body));
    };
    if (!this.allowed(req)) return reply(401);
    if (req.method !== "POST") return reply(405);
    let msg;
    try {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1e6) return reply(413);
      }
      msg = JSON.parse(body);
    } catch {
      return reply(400);
    }
    if (msg?.id == null) return reply(202);
    const answer = (result) =>
      reply(200, { jsonrpc: "2.0", id: msg.id, result });
    if (msg.method === "initialize")
      return answer({
        protocolVersion: msg.params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "geeksky", version: "1.0.0" },
      });
    if (msg.method === "ping") return answer({});
    if (msg.method === "tools/list")
      return answer({
        tools: [
          {
            name: this.tool.name,
            description: this.tool.description,
            inputSchema: this.tool.parameters,
          },
        ],
      });
    if (msg.method === "tools/call")
      return answer(await this.call(msg.params?.name, msg.params?.arguments));
    reply(200, {
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: "Unsupported request" },
    });
  }
  close() {
    this.http.close();
    this.http.closeAllConnections();
  }
}

const content = (items = []) =>
  items.map((item) => {
    if (item.type !== "inputImage")
      return { type: "text", text: plain(item.text) };
    const [, mimeType, data] = /^data:([^;]+);base64,(.*)$/s.exec(
      item.imageUrl,
    );
    return { type: "image", mimeType, data };
  });

// Speaks ACP to the CLI, and to Subscription in the messages it already knows.
class Antigravity {
  constructor(launch = spawn) {
    const env = { ...process.env };
    takeProviderEnvironment(env);
    this.cwd = join(tmpdir(), "geeksky-agent");
    fs.mkdirSync(this.cwd, { recursive: true });
    this.child = launch(
      command(),
      // Leave out the person's own plugins, rules and servers.
      ["acp", "--include-default-customizations=false"],
      {
        env,
        cwd: this.cwd,
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    this.pending = new Map();
    this.calls = new Map();
    this.seq = 0;
    this.child.once("error", () => this.close("Could not start Antigravity."));
    this.child.once("exit", () =>
      this.close("Antigravity stopped. Update it and try again."),
    );
    this.child.stdin.on("error", () =>
      this.close("Lost the connection to Antigravity."),
    );
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      if (this.closed) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg?.method) this.receive(msg);
      else this.pending.get(msg?.id)?.(msg);
    });
  }
  write(msg) {
    if (!this.closed)
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  }
  rpc(method, params, ms = 45000) {
    if (this.closed) return Promise.reject(Error("Antigravity disconnected."));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer =
        ms &&
        setTimeout(
          () =>
            this.pending.get(id)?.({
              error: { message: "Antigravity timed out. Try again." },
            }),
          ms,
        );
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (!msg.error) return resolve(msg.result);
        const { code, message } = msg.error;
        const text = message || "Antigravity request failed.";
        reject(
          Error(
            code === -32000 || /auth|sign.?in|log.?in/i.test(text)
              ? signIn
              : text,
          ),
        );
      });
      this.write({ id, method, params });
    });
  }
  receive({ id, method, params: p }) {
    if (method === "session/request_permission") {
      // Geeksky's own review covers "desktop". Nothing else gets permission:
      // no shell, no file changes, no other server.
      const { ServerName, ToolName } = p.toolCall?.rawInput || {};
      const ours = ServerName === "geeksky" && ToolName === "desktop";
      const option = p.options?.find(
        (o) => o.kind === (ours ? "allow_once" : "reject_once"),
      );
      return this.write({
        id,
        result: {
          outcome: option
            ? { outcome: "selected", optionId: option.optionId }
            : { outcome: "cancelled" },
        },
      });
    }
    if (id != null)
      return this.write({
        id,
        error: { code: -32601, message: "Unsupported request" },
      });
    const { update } = p || {};
    if (
      update?.sessionUpdate === "agent_message_chunk" &&
      update.content?.type === "text"
    )
      this.emit("item/agentMessage/delta", { delta: update.content.text });
  }
  emit(method, params, id) {
    if (this.turnId && !this.closed)
      this.onEvent?.({
        id,
        method,
        params: { threadId: this.sessionId, turnId: this.turnId, ...params },
      });
  }
  initialize() {
    return (this.hello ??= this.rpc("initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: {
        name: "geeksky",
        title: "Geeksky",
        version: require("../package.json").version,
      },
    }));
  }
  async session(mcpServers = [], append) {
    await this.initialize();
    const session = await this.rpc("session/new", {
      cwd: this.cwd,
      mcpServers,
      ...(append
        ? { _meta: { antigravity: { systemPrompt: { append } } } }
        : {}),
    });
    this.sessionId = session.sessionId;
    return geminiModels(session.models?.availableModels);
  }
  async login() {
    await this.initialize();
    // Antigravity opens Google's page in the browser and keeps the sign-in.
    await this.rpc("authenticate", { methodId: "oauth-personal" }, 180000);
  }
  async open(tool, append, model) {
    this.tools = new ToolServer(
      tool,
      (name, args) =>
        new Promise((resolve) => {
          const id = "call-" + ++this.seq;
          const refuse = (text) =>
            resolve({ isError: true, content: [{ type: "text", text }] });
          if (!this.turnId) return refuse("Stopped by the user.");
          const steps = untilNextLook(args?.steps);
          const left =
            steps === args?.steps ? 0 : args.steps.length - steps.length;
          this.calls.set(id, { resolve, refuse, ran: left && steps.length });
          this.emit(
            "item/tool/call",
            { tool: name, arguments: { ...args, steps } },
            id,
          );
        }),
    );
    const models = await this.session([await this.tools.listen()], append);
    const choice = model ? models.find((m) => m.id === model) : models[0];
    if (!choice) throw Error("Select an available Gemini model in Settings.");
    await this.rpc("session/set_model", {
      sessionId: this.sessionId,
      modelId: choice.id,
    });
    return choice.id;
  }
  // Subscription's side.
  send({ id, result }) {
    const call = this.calls.get(id);
    this.calls.delete(id);
    if (!call) return;
    const items = content(result.contentItems);
    const said = this.overheard?.();
    if (said)
      items.unshift({
        type: "text",
        text: `While you worked, the user said: ${JSON.stringify(said)}. Answer that in one short sentence, then continue or adapt the task.`,
      });
    if (call.ran && result.success)
      items.unshift({
        type: "text",
        text: `Only the first ${call.ran} step(s) ran. The screen changed, so look at the new screenshot, then send the remaining steps with fresh positions.`,
      });
    call.resolve({ isError: !result.success, content: items });
  }
  async request(method, params) {
    if (method === "turn/interrupt") {
      if (params.turnId === this.turnId) this.cancel();
      return {};
    }
    if (method !== "turn/start") throw Error("Unsupported request");
    // A cancelled turn has to finish before the next one can start.
    await this.running;
    const id = (this.turnId = "turn-" + ++this.seq);
    // Start once the caller has remembered this turn's id.
    this.running = new Promise((resolve) => setImmediate(resolve))
      .then(() => {
        if (this.turnId !== id) return { stopReason: "cancelled" };
        return this.rpc(
          "session/prompt",
          {
            sessionId: this.sessionId,
            prompt: params.input.map((part) => {
              if (part.type === "text")
                return { type: "text", text: plain(part.text) };
              const [image] = content([
                { type: "inputImage", imageUrl: part.url },
              ]);
              return image;
            }),
          },
          0,
        );
      })
      .then(
        ({ stopReason }) => ({
          status: "completed",
          ...(stopReason === "end_turn"
            ? {}
            : {
                status: "failed",
                error: { message: "Gemini stopped before finishing." },
              }),
        }),
        (error) => ({ status: "failed", error: { message: error.message } }),
      )
      .then((turn) => {
        if (this.turnId !== id) return;
        this.emit("turn/completed", { turn });
        this.turnId = null;
      });
    return { turn: { id } };
  }
  cancel() {
    this.turnId = null;
    for (const call of this.calls.values()) call.refuse("Stopped by the user.");
    this.calls.clear();
    this.write({
      method: "session/cancel",
      params: { sessionId: this.sessionId },
    });
  }
  close(message) {
    if (this.closed) return;
    if (this.turnId) this.cancel();
    this.closed = true;
    for (const reject of this.pending.values())
      reject({ error: { message: message || "Cancelled" } });
    this.tools?.close();
    this.child.stdin.end();
    this.child.kill();
    if (message) this.onError?.(message);
  }
}

function geminiModels(list) {
  if (!Array.isArray(list)) return [];
  const rank = (id) => (preferred.indexOf(id) + 1 || 99) - 1;
  return list
    .filter((m) => /^gemini-[a-z0-9.-]{1,80}$/.test(m?.modelId))
    .map((m) => ({ id: m.modelId, name: String(m.name || m.modelId) }))
    .sort((a, b) => rank(a.id) - rank(b.id));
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
    while ((end = /[.!?…:](?=\s)|\n/.exec(this.text))) {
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

class GeminiAccount extends Subscription {
  connecting = "Connecting to Google…";
  constructor(key, callbacks, Transport = Antigravity) {
    // Sound always becomes text on this computer.
    super(key, { ...callbacks, localVoice: true }, Transport);
    this.notes = [];
    this.talker = new Talker(this.say);
    this.server.overheard = () => this.takeNotes();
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
  async start() {
    // Centers from the list work in one call with typing. A ref would not.
    const tool = desktopTool({ zoom: this.zoom });
    this.selected?.(
      await this.server.open(
        tool,
        [
          instructions,
          `Your only tool is "${tool.name}" on the MCP server "geeksky". Call it directly with this input schema, without reading any schema file first: ${JSON.stringify(tool.parameters)}`,
          "Be quick. Put everything that fits in one call, such as a click on a field followed by typing. In one call, never put a click after another click, typing, key press, scroll or app launch: it needs a new screenshot.",
          "The first screenshot is attached to the message. After each desktop call you get a fresh text list of the controls on screen, and the new screenshot as a saved media file. When the list shows what you need for the next step, act right away without opening the file. Open that one file only when the list isn't enough, or to check a result you can't confirm otherwise. Open no other file. Never use shell, browser, other tools or agents. Do not write plans, tasks or artifacts.",
          "You and the user are talking while you work. In the same reply as each desktop call, first write one short, natural sentence about what you're doing. It is read out loud, so no markdown, lists or coordinates. If the user only wants to chat or asks something, answer in one or two sentences without using the tool. Finish with one short sentence.",
          this.preferences,
        ]
          .filter(Boolean)
          .join("\n"),
        this.model,
      ),
    );
    this.threadId = this.server.sessionId;
  }
}

// The signed-in account's models, or none. With login, opens Google's page.
let signingIn;
async function geminiAccount(login) {
  signingIn?.close();
  const client = (signingIn = new Antigravity());
  try {
    try {
      return await client.session();
    } catch (error) {
      if (error.message !== signIn) throw error;
      if (!login) return [];
    }
    await client.login();
    return await client.session();
  } finally {
    client.close();
    if (signingIn === client) signingIn = null;
  }
}
module.exports = {
  Antigravity,
  GeminiAccount,
  ToolServer,
  geminiAccount,
  Talker,
  install,
  geminiModels,
  untilNextLook,
  command,
};
