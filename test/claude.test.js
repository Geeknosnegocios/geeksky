const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const manifest = require("../package.json");

const wait = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const file = require.resolve("../app/claude");

// Loads the module as a build that includes it, or not.
function load(t, included) {
  const before = manifest.geeksky;
  manifest.geeksky = { claudeCode: included };
  delete require.cache[file];
  const loaded = require("../app/claude");
  t.after(() => {
    manifest.geeksky = before;
    delete require.cache[file];
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-"));
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  fs.writeFileSync(path.join(dir, name), "");
  const { PATH } = process.env;
  process.env.PATH = dir + path.delimiter + PATH;
  t.after(() => {
    process.env.PATH = PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return loaded;
}
async function agent(t) {
  const { ClaudeCode } = load(t, true);
  const sent = [];
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill() {},
  });
  child.stdin.on("data", (data) => {
    for (const line of String(data).trim().split("\n"))
      sent.push(JSON.parse(line));
  });
  let launched;
  const client = new ClaudeCode((program, args, options) => {
    launched = { args, options };
    return child;
  });
  t.after(() => client.close());
  await client.open(
    { name: "desktop", description: "d", parameters: {} },
    "rules",
    "sonnet",
  );
  const say = (msg) => child.stdout.write(JSON.stringify(msg) + "\n");
  return { client, sent, say, launched };
}

test("the public build doesn't include it", (t) => {
  assert.equal(require("../package.json").geeksky.claudeCode, false);
  const { command, included } = load(t, false);
  assert.equal(included, false);
  assert.throws(command, /Open Claude Code/);
});

test("it gets one tool, no key and no token on the command line", async (t) => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  t.after(() => delete process.env.ANTHROPIC_API_KEY);
  const { launched, client } = await agent(t);
  const { args, options } = launched;
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(after("--tools"), "");
  assert.equal(after("--setting-sources"), "");
  assert.equal(after("--allowedTools"), "mcp__geeksky__desktop");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.ok(!args.join(" ").includes(client.tools.token));
  assert.equal(options.env.ANTHROPIC_API_KEY, undefined);
});

test("only someone signed in to Claude Code can connect", async (t) => {
  const { claudeAccount } = load(t, true);
  const status = (loggedIn) => async (program, args) => {
    // It asks, and never starts a sign-in.
    assert.deepEqual(args, ["auth", "status"]);
    return { stdout: JSON.stringify({ loggedIn }) };
  };
  assert.equal((await claudeAccount(status(true)))[0].id, "sonnet");
  await assert.rejects(claudeAccount(status(false)), /Open Claude Code/);
});

test("words stream, the turn ends, and stopping interrupts it", async (t) => {
  const { client, sent, say } = await agent(t);
  const events = [];
  client.onEvent = ({ method, params }) => events.push([method, params]);
  const input = [{ type: "text", text: "oi" }];
  await client.request("turn/start", { input });
  await wait();
  assert.equal(sent[0].message.content[0].text, "oi");
  say({
    type: "stream_event",
    event: {
      type: "content_block_delta",
      delta: { type: "text_delta", text: "Oi!" },
    },
  });
  say({ type: "result", is_error: false });
  await wait();
  assert.deepEqual(
    events.map(([method]) => method),
    ["item/agentMessage/delta", "turn/completed"],
  );
  const { turn } = await client.request("turn/start", { input });
  await wait();
  await client.request("turn/interrupt", { turnId: turn.id });
  await wait();
  assert.equal(sent.at(-1).request.subtype, "interrupt");
  // The next request waits until Claude has really stopped.
  let started = false;
  client.request("turn/start", { input }).then(() => (started = true));
  await wait();
  assert.equal(started, false);
  say({ type: "result", is_error: true, result: "interrupted" });
  await wait();
  assert.equal(started, true);
  assert.equal(events.length, 2);
});
