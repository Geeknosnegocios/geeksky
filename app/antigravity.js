// Gemini through the Google account signed in to the official Antigravity CLI.
// Geeksky never reads that sign-in. Antigravity runs unmodified over its own
// Agent Client Protocol and calls one MCP tool, "desktop", served from here.
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join, delimiter } = require("node:path");
const { Conversation, namedTool, quickRules, talkRules } = require("./talk");
const { ToolAgent, content, plain } = require("./tool-agent");
const { desktopTool } = require("./zoom");
const { instructions } = require("./realtime");
const { takeProviderEnvironment } = require("./providers");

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

// Speaks ACP to the CLI, and to Subscription in the messages it already knows.
class Antigravity extends ToolAgent {
  // Other agents that speak the same protocol change only these.
  name = "Antigravity";
  signIn = signIn;
  folder = "geeksky-agent";
  program = command;
  // Leave out the person's own plugins, rules and servers.
  args = ["acp", "--include-default-customizations=false"];
  constructor(launch = spawn, setup = {}) {
    super();
    Object.assign(this, setup);
    const env = { ...process.env };
    takeProviderEnvironment(env);
    this.cwd = join(tmpdir(), this.folder);
    fs.mkdirSync(this.cwd, { recursive: true });
    this.prepare?.();
    this.child = launch(this.program(), this.args, {
      env,
      cwd: this.cwd,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.pending = new Map();
    this.seq = 0;
    this.child.once("error", () => this.close(`Could not start ${this.name}.`));
    this.child.once("exit", () =>
      this.close(`${this.name} stopped. Update it and try again.`),
    );
    this.child.stdin.on("error", () =>
      this.close(`Lost the connection to ${this.name}.`),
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
    if (this.closed) return Promise.reject(Error(`${this.name} disconnected.`));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer =
        ms &&
        setTimeout(
          () =>
            this.pending.get(id)?.({
              error: { message: `${this.name} timed out. Try again.` },
            }),
          ms,
        );
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (!msg.error) return resolve(msg.result);
        const { code, message } = msg.error;
        const text = message || `${this.name} request failed.`;
        reject(
          Error(
            code === -32000 || /auth|sign.?in|log.?in/i.test(text)
              ? this.signIn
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
    const server = await this.serve(tool);
    const models = await this.session([server], append);
    const choice = model ? models.find((m) => m.id === model) : models[0];
    if (!choice) throw Error("Select an available Gemini model in Settings.");
    await this.rpc("session/set_model", {
      sessionId: this.sessionId,
      modelId: choice.id,
    });
    return choice.id;
  }
  // Subscription's side.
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
    this.refuseCalls();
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

class GeminiAccount extends Conversation {
  connecting = "Connecting to Google…";
  constructor(key, callbacks, Transport = Antigravity) {
    super(key, callbacks, Transport);
  }
  async start() {
    // Centers from the list work in one call with typing. A ref would not.
    const tool = namedTool(desktopTool({ zoom: this.zoom }));
    this.selected?.(
      await this.server.open(
        tool,
        [
          instructions,
          `Your only tool is "${tool.name}" on the MCP server "geeksky". Call it directly with this input schema, without reading any schema file first: ${JSON.stringify(tool.parameters)}`,
          quickRules,
          "The first screenshot is attached to the message. After each desktop call you get a fresh text list of the controls on screen, and the new screenshot as a saved media file. When the list shows what you need for the next step, act right away without opening the file. Open that one file only when the list isn't enough, or to check a result you can't confirm otherwise. Open no other file. Never use shell, browser, other tools or agents. Do not write plans, tasks or artifacts.",
          talkRules,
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
  install,
  geminiAccount,
  geminiModels,
  command,
};
