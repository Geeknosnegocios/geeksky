// OpenCode, the open-source agent, with whatever AI this person connected to it.
// It runs unmodified, over the same protocol as Antigravity. By default it lets
// every tool run without asking, so its own shell, files and web are taken away
// here, in a private folder. The person's setup stays as it is.
const fs = require("node:fs");
const { join, delimiter } = require("node:path");
const { Antigravity } = require("./antigravity");
const { Conversation, namedTool, quickRules, talkRules } = require("./talk");
const { desktopTool } = require("./zoom");
const { instructions } = require("./realtime");

const missing = "Install OpenCode and connect an AI in it, then try again.";
const permissions = [
  { action: "*", resource: "*", effect: "deny" },
  ...["shell", "edit", "read", "glob", "grep", "webfetch", "websearch"].map(
    (action) => ({ action, resource: "*", effect: "deny" }),
  ),
  ...["subagent", "skill", "question", "execute", "external_directory"].map(
    (action) => ({ action, resource: "*", effect: "deny" }),
  ),
  { action: "geeksky_desktop", resource: "*", effect: "allow" },
];

function command(env = process.env) {
  const win = process.platform === "win32";
  const name = win ? "opencode.exe" : "opencode";
  const inside = join("node_modules", "@opencode", "cli", "bin");
  for (const dir of [
    ...(env.PATH || env.Path || "").split(delimiter),
    ...(win && env.APPDATA ? [join(env.APPDATA, "npm")] : []),
  ])
    // npm puts a script on the path, and the program next to it.
    for (const file of dir ? [join(dir, name), join(dir, inside, name)] : [])
      if (fs.existsSync(file)) return file;
  throw Error(missing);
}

class OpenCode extends Antigravity {
  constructor(launch, extra = {}) {
    super(launch, {
      name: "OpenCode",
      signIn: missing,
      folder: "geeksky-opencode",
      program: command,
      args: ["acp"],
      prepare() {
        this.configure();
      },
      configure(servers = {}) {
        fs.writeFileSync(
          join(this.cwd, "opencode.json"),
          JSON.stringify({ ...extra, permissions, mcp: { servers } }),
          { mode: 0o600 },
        );
      },
    });
  }
  // The desktop tool is allowed above and never asks. Anything that does ask
  // is something else.
  receive(msg) {
    if (msg.method !== "session/request_permission") return super.receive(msg);
    const option = msg.params?.options?.find((o) => o.kind === "reject_once");
    this.write({
      id: msg.id,
      result: {
        outcome: option
          ? { outcome: "selected", optionId: option.optionId }
          : { outcome: "cancelled" },
      },
    });
  }
  async session(rules = "") {
    // It has no other place for rules. Read when a session starts.
    fs.writeFileSync(join(this.cwd, "AGENTS.md"), rules);
    await this.initialize();
    const session = await this.rpc("session/new", {
      cwd: this.cwd,
      mcpServers: [],
    });
    this.sessionId = session.sessionId;
    const setting = session.configOptions?.find((o) => o.id === "model");
    const list = (setting?.options || []).flatMap((o) => o.options || o);
    return list
      .filter((o) => /^[\w.:@~-]+(?:\/[\w.:@~-]+)+$/.test(o?.value))
      .map((o) => ({ id: o.value, name: String(o.name || o.value) }))
      .sort(
        (a, b) =>
          (b.id === setting.currentValue) - (a.id === setting.currentValue),
      );
  }
  async open(tool, rules, model) {
    const { url, headers } = await this.serve(tool);
    this.configure({
      geeksky: {
        type: "remote",
        url,
        headers: Object.fromEntries(headers.map((h) => [h.name, h.value])),
        oauth: false,
        // Otherwise the tool hides behind "execute", which can run code.
        codemode: false,
      },
    });
    const models = await this.session(rules);
    const choice = models.find((m) => m.id === model) || models[0];
    if (!choice) throw Error(missing);
    await this.rpc("session/set_config_option", {
      sessionId: this.sessionId,
      configId: "model",
      value: choice.id,
    });
    return choice.id;
  }
}

class OpenCodeAccount extends Conversation {
  connecting = "Connecting to OpenCode…";
  constructor(key, callbacks, Transport = OpenCode) {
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
          "Your only tool is geeksky_desktop. You have no shell, files, web or other agents.",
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
async function openCodeModels() {
  const client = new OpenCode();
  try {
    return await client.session();
  } finally {
    client.close();
  }
}
module.exports = { OpenCode, OpenCodeAccount, openCodeModels, command };
