// Claude through the Claude Code this person installed and signed in to. It runs
// unmodified. Geeksky never opens a sign-in or reads one. Anthropic doesn't let
// other apps offer a Claude.ai login, so builds for other people leave this out:
// see "claudeCode" in package.json.
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const { homedir, tmpdir } = require("node:os");
const { join, delimiter } = require("node:path");
const { Conversation, namedTool, quickRules, talkRules } = require("./talk");
const { ToolAgent, content, plain } = require("./tool-agent");
const { desktopTool } = require("./zoom");
const { instructions } = require("./realtime");
const { takeProviderEnvironment } = require("./providers");

const included = require("../package.json").geeksky?.claudeCode === true;
const missing = "Open Claude Code, sign in there, then try again.";
const models = ["sonnet", "opus"];

function command(env = process.env) {
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  const folders = [
    join(homedir(), ".local", "bin"),
    ...(env.PATH || env.Path || "").split(delimiter),
  ];
  const dir = folders.find((dir) => dir && fs.existsSync(join(dir, name)));
  if (!included || !dir) throw Error(missing);
  return join(dir, name);
}
// A key in the environment would be billed instead of the person's plan.
function environment() {
  const env = { ...process.env };
  takeProviderEnvironment(env);
  for (const name of Object.keys(env))
    if (/^(?:ANTHROPIC|CLAUDE)/i.test(name)) delete env[name];
  return env;
}
async function claudeAccount(run = promisify(execFile)) {
  const { stdout } = await run(command(), ["auth", "status"], {
    env: environment(),
    windowsHide: true,
    timeout: 20000,
  }).catch(() => ({ stdout: "" }));
  let status;
  try {
    status = JSON.parse(stdout);
  } catch {
    // An older version, or nobody signed in.
  }
  if (!status?.loggedIn) throw Error(missing);
  return models.map((id) => ({ id }));
}

class ClaudeCode extends ToolAgent {
  constructor(launch = spawn) {
    super();
    this.launch = launch;
    this.program = command();
  }
  async open(tool, prompt, model) {
    const { url, headers } = await this.serve(tool);
    const cwd = fs.mkdtempSync(join(tmpdir(), "geeksky-claude-"));
    this.cwd = cwd;
    // In a file, so the token isn't on a command line others can list.
    const config = join(cwd, "mcp.json");
    const server = {
      type: "http",
      url,
      headers: Object.fromEntries(headers.map((h) => [h.name, h.value])),
    };
    fs.writeFileSync(
      config,
      JSON.stringify({ mcpServers: { geeksky: server } }),
      { mode: 0o600 },
    );
    if (this.closed) throw Error("Cancelled");
    this.sessionId = "claude";
    this.child = this.launch(
      this.program,
      [
        "-p",
        ...["--input-format", "stream-json", "--output-format", "stream-json"],
        ...["--verbose", "--include-partial-messages"],
        // One tool. No shell, files, web, plugins, hooks or other servers.
        ...["--tools", "", "--strict-mcp-config", "--mcp-config", config],
        ...["--allowedTools", "mcp__geeksky__desktop"],
        ...["--setting-sources", "", "--no-session-persistence"],
        ...["--model", models.includes(model) ? model : models[0]],
        ...["--effort", "low", "--system-prompt", prompt],
      ],
      {
        env: environment(),
        cwd,
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    const { child } = this;
    child.once("error", () => this.close("Could not start Claude Code."));
    child.once("exit", () => {
      fs.rm(cwd, { recursive: true, force: true }, () => {});
      this.close("Claude Code stopped. Try again.");
    });
    child.stdin.on("error", () =>
      this.close("Claude Code stopped. Try again."),
    );
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (this.closed) return;
      try {
        this.receive(JSON.parse(line));
      } catch {
        // Not a message.
      }
    });
    return models.includes(model) ? model : models[0];
  }
  write(msg) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(msg) + "\n");
  }
  receive(msg) {
    if (msg.type === "stream_event") {
      const { event } = msg;
      if (event?.type === "content_block_start" && event.index > 0)
        this.emit("item/agentMessage/delta", { delta: "\n" });
      if (event?.delta?.type === "text_delta")
        this.emit("item/agentMessage/delta", { delta: event.delta.text });
    } else if (msg.type === "result") {
      const failed = msg.is_error === true;
      this.finished?.({
        status: failed ? "failed" : "completed",
        ...(failed ? { error: { message: this.reason(msg.result) } } : {}),
      });
    }
  }
  reason(text) {
    if (/log ?in|authenticat|oauth/i.test(text)) return missing;
    if (/limit|quota/i.test(text)) return "Claude usage limit reached.";
    return "Claude couldn’t finish. Try again.";
  }
  async request(method, params) {
    if (method === "turn/interrupt") {
      if (params.turnId === this.turnId) this.cancel();
      return {};
    }
    if (method !== "turn/start") throw Error("Unsupported request");
    // A cancelled turn has to finish before the next one can start.
    await this.running;
    if (this.closed) throw Error("Claude Code stopped. Try again.");
    const id = (this.turnId = "turn-" + ++this.seq);
    this.running = new Promise((resolve) => {
      this.finished = (turn) => {
        this.finished = null;
        if (this.turnId === id) {
          this.emit("turn/completed", { turn });
          this.turnId = null;
        }
        resolve();
      };
    });
    const parts = params.input.map((part) => {
      if (part.type === "text") return { type: "text", text: plain(part.text) };
      const [image] = content([{ type: "inputImage", imageUrl: part.url }]);
      return {
        type: "image",
        source: {
          type: "base64",
          media_type: image.mimeType,
          data: image.data,
        },
      };
    });
    // Start once the caller has remembered this turn's id.
    setImmediate(() => {
      if (this.turnId !== id) return this.finished?.({ status: "cancelled" });
      this.write({ type: "user", message: { role: "user", content: parts } });
      this.sent = true;
    });
    return { turn: { id } };
  }
  cancel() {
    this.refuseCalls();
    if (this.sent)
      this.write({
        type: "control_request",
        request_id: "stop-" + ++this.seq,
        request: { subtype: "interrupt" },
      });
    this.sent = false;
  }
  close(message) {
    if (this.closed) return;
    this.refuseCalls();
    this.closed = true;
    this.finished?.({ status: "cancelled" });
    this.tools?.close();
    this.child?.stdin.end();
    this.child?.kill();
    if (message) this.onError?.(message);
  }
}

class ClaudeAccount extends Conversation {
  connecting = "Connecting to Claude…";
  constructor(key, callbacks, Transport = ClaudeCode) {
    super(key, callbacks, Transport);
  }
  async start() {
    const tool = namedTool(desktopTool({ zoom: this.zoom }));
    this.selected?.(
      await this.server.open(
        tool,
        [
          instructions,
          "Coordinates are always 0 to 1000 on both axes, never pixels. Never mention them.",
          quickRules,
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
module.exports = {
  ClaudeCode,
  ClaudeAccount,
  claudeAccount,
  included,
  command,
};
