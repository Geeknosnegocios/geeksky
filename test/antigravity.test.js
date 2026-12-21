const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const {
  Antigravity,
  ToolServer,
  geminiModels,
  untilNextLook,
} = require("../app/antigravity");
const { named } = require("../app/controls/cost");
const { spokenStop } = require("../app/languages");
const { spokenAnswer } = require("../app/controls/answer");

const tool = { name: "desktop", description: "d", parameters: {} };
const wait = () => new Promise((resolve) => setTimeout(resolve, 20));

// Stands in for "agy acp". Records what it was sent.
function agent(t, handlers = {}) {
  const sent = [];
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill() {},
  });
  const say = (msg) => child.stdout.write(JSON.stringify(msg) + "\n");
  child.stdin.on("data", (data) => {
    for (const line of String(data).trim().split("\n")) {
      const msg = JSON.parse(line);
      sent.push(msg);
      const answer = {
        initialize: {},
        "session/new": {
          sessionId: "s1",
          models: {
            availableModels: [
              { modelId: "gemini-helium-high", name: "High" },
              { modelId: "gemini-4-hydrogen-low", name: "Low" },
            ],
          },
        },
        "session/set_model": {},
        ...handlers,
      }[msg.method];
      if (msg.id != null && msg.method && answer)
        say({
          jsonrpc: "2.0",
          id: msg.id,
          ...(answer.error ? answer : { result: answer }),
        });
    }
  });
  const path = process.env.PATH;
  const fs = require("node:fs");
  const dir = fs.mkdtempSync(
    require("node:path").join(require("node:os").tmpdir(), "agy-"),
  );
  const name = process.platform === "win32" ? "agy.exe" : "agy";
  fs.writeFileSync(require("node:path").join(dir, name), "");
  process.env.PATH = dir;
  t.after(() => {
    process.env.PATH = path;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let launched;
  const client = new Antigravity((program, args) => {
    launched = { program, args };
    return child;
  });
  t.after(() => client.close());
  return { client, sent, say, launched };
}

test("the quickest model the account offers comes first", async (t) => {
  const { client, sent } = agent(t);
  assert.equal(await client.open(tool, "rules"), "gemini-4-hydrogen-low");
  const [server] = sent.find((m) => m.method === "session/new").params
    .mcpServers;
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.deepEqual(geminiModels([{ modelId: "claude-x" }, null]), []);
});

test("only the desktop tool gets permission", async (t) => {
  const { client, sent, say } = agent(t);
  await client.open(tool, "rules");
  const options = [
    { optionId: "yes", kind: "allow_once" },
    { optionId: "no", kind: "reject_once" },
  ];
  const ask = async (id, rawInput) => {
    say({
      id,
      method: "session/request_permission",
      params: { options, toolCall: { rawInput } },
    });
    await wait();
    return sent.find((m) => m.id === id && m.result).result.outcome.optionId;
  };
  assert.equal(
    await ask("a", { ServerName: "geeksky", ToolName: "desktop" }),
    "yes",
  );
  assert.equal(await ask("b", { CommandLine: "del /q *" }), "no");
  assert.equal(
    await ask("c", { ServerName: "other", ToolName: "desktop" }),
    "no",
  );
});

test("the tool server refuses callers without this launch's token", async (t) => {
  const server = new ToolServer(tool, async () => ({ content: [] }));
  t.after(() => server.close());
  const { url, headers } = await server.listen();
  const post = (authorization) =>
    fetch(url, {
      method: "POST",
      headers: { authorization },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  assert.equal((await post("Bearer wrong")).status, 401);
  const good = await (await post(headers[0].value)).json();
  assert.equal(good.result.tools[0].name, "desktop");
});

test("stopping refuses the action that was waiting and later ones", async (t) => {
  const { client, sent } = agent(t);
  await client.open(tool, "rules");
  const calls = [];
  client.onEvent = (event) => calls.push(event);
  const { turn } = await client.request("turn/start", {
    input: [{ type: "text", text: "oi" }],
  });
  await wait();
  const waiting = client.tools.call("desktop", { steps: [] });
  assert.equal(calls.length, 1);
  await client.request("turn/interrupt", { turnId: turn.id });
  assert.equal((await waiting).isError, true);
  assert.equal((await client.tools.call("desktop", {})).isError, true);
  assert.equal(calls.length, 1);
  assert.ok(sent.some((m) => m.method === "session/cancel"));
});

test("an account that isn't signed in gets one clear message", async (t) => {
  const { client } = agent(t, {
    "session/new": {
      error: { code: -32000, message: "Authentication required" },
    },
  });
  await assert.rejects(
    client.session(),
    /^Error: Sign in with Google in Settings first\.$/,
  );
});

test("Portuguese buttons, answers and Stop are understood", () => {
  for (const [name, kind] of [
    ["Finalizar compra", "pay"],
    ["Impulsionar publicação", "pay"],
    ["Remover", "delete"],
    ["Não salvar", "delete"],
    ["Publicar", "send"],
    ["Ativar campanha", "send"],
    ["Permitir", "agree"],
    ["Renomear", "move"],
    ["Configurações", null],
    ["Pedidos", null],
  ])
    assert.equal(named(name), kind, name);
  for (const text of ["Pare", "parar.", "Para tudo!", "stop"])
    assert.ok(spokenStop(text), text);
  assert.ok(!spokenStop("para baixo"));
  const words = { yes: "Permitir", no: "Não enviar" };
  assert.equal(spokenAnswer("Permitir.", words), true);
  assert.equal(spokenAnswer("Não", words), false);
  assert.equal(spokenAnswer("não permitir", words), null);
});

test("a click planned after typing waits for a new screen", async (t) => {
  const click = { action: "click", x: 1, y: 1 };
  const type = { action: "type", text: "oi" };
  assert.deepEqual(untilNextLook([click, type, click]), [click, type]);
  assert.deepEqual(untilNextLook([click, click]), [click]);
  assert.deepEqual(untilNextLook([{ action: "wait" }, click, type]), [
    { action: "wait" },
    click,
    type,
  ]);
  const { client } = agent(t);
  await client.open(tool, "rules");
  let event;
  client.onEvent = (e) => (event = e);
  await client.request("turn/start", { input: [{ type: "text", text: "oi" }] });
  await wait();
  const call = client.tools.call("desktop", { steps: [click, type, click] });
  assert.equal(event.params.arguments.steps.length, 2);
  client.send({
    id: event.id,
    result: {
      success: true,
      contentItems: [{ type: "inputText", text: "ok" }],
    },
  });
  assert.match((await call).content[0].text, /first 2 step/);
});
