const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const {
  Antigravity,
  GeminiAccount,
  geminiModels,
  install,
} = require("../app/antigravity");
const { ToolServer } = require("../app/tool-agent");
const { Talker, stages, moved, listed } = require("../app/talk");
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

test("a whole plan runs in one go, finding each next control again", async (t) => {
  const click = (x, y) => ({ action: "click", x, y, effect: "none" });
  const type = { action: "type", text: "oi", effect: "none" };
  assert.deepEqual(stages([click(1, 1), type, click(2, 2), type]), [
    [click(1, 1), type],
    [click(2, 2), type],
  ]);
  const before = [
    ["textfield", "Nome", 100, 100, "a"],
    ["button", "Salvar", 100, 300, "b"],
  ];
  // It moved down after the first step.
  const after = [["button", "Salvar", 100, 340, "c"]];
  assert.equal(moved(click(100, 300), before, after).y, 340);
  assert.equal(moved(click(500, 500), before, after), null);
  assert.equal(moved(click(100, 300), before, []), null);
  assert.equal(moved(click(100, 300), before, [...after, ...after]), null);
  // Without the first list, the name the AI gave is enough, if it's the only one.
  assert.equal(moved(click(5, 5), [], after, "salvar").y, 340);
  assert.equal(moved(click(5, 5), [], [...after, ...after], "Salvar"), null);
  assert.equal(moved(click(5, 5), [], after, "Enviar"), null);
  assert.deepEqual(listed("nada"), []);

  const run = async (lists) => {
    const acted = [];
    const { client, log } = conversation(t, {
      observe: async () =>
        "Controls: " + JSON.stringify(lists.shift() ?? after),
      act: async (steps) => void acted.push(steps),
    });
    await client.ask("preenche");
    await client.receive({
      id: "c1",
      method: "item/tool/call",
      params: {
        threadId: "s1",
        turnId: client.current.id,
        tool: "desktop",
        arguments: { steps: [click(100, 100), type, click(100, 300)] },
      },
    });
    return { acted, result: log.find(([name]) => name === "send")[1].result };
  };
  const good = await run([before, after]);
  assert.equal(good.acted.length, 2);
  assert.equal(good.acted[1][0].y, 340);
  const gone = await run([before, []]);
  assert.equal(gone.acted.length, 1);
  assert.match(gone.result.contentItems[0].text, /first 2 step/);
});

// Drives the account client by hand, with no program behind it.
function conversation(t, overrides = {}) {
  const log = [];
  class Quiet {
    sessionId = "s1";
    open = async () => "gemini-4-hydrogen-low";
    request = async (method, params) => {
      log.push([method, params]);
      return { turn: { id: "t" + log.length } };
    };
    send = (msg) => log.push(["send", msg]);
    close() {}
  }
  const client = new GeminiAccount(
    "",
    {
      status() {},
      arm() {},
      prepare() {},
      cancel: () => log.push(["cancel"]),
      frame: async () => "data:image/jpeg;base64,AAAA",
      act: async () => "Executed",
      say: (text) => log.push(["say", text]),
      done: (text) => log.push(["done", text]),
      error: (text) => log.push(["error", text]),
      workflow: (text) => void log.push(["workflow", text]),
      partial() {},
      ...overrides,
    },
    Quiet,
  );
  t.after(() => client.close());
  const hear = (text) => {
    const controller = new AbortController();
    client.speech.start();
    client.speech.submit("audio", {
      controller,
      last: true,
      result: Promise.resolve(text),
    });
    return wait();
  };
  const event = (method, params, id) =>
    client.receive({
      id,
      method,
      params: { threadId: "s1", turnId: client.current.id, ...params },
    });
  return { client, log, hear, event, names: () => log.map(([name]) => name) };
}

test("talking during a task joins it instead of stopping it", async (t) => {
  const { client, log, hear, event, names } = conversation(t);
  await client.ask("preenche o nome");
  await hear("e coloca o sobrenome também");
  assert.ok(!names().includes("cancel"));
  assert.equal(client.takeNotes(), "e coloca o sobrenome também");
  await hear("usa letra maiúscula");
  await event("item/agentMessage/delta", { delta: "Pronto, terminei." });
  await event("turn/completed", { turn: { status: "completed" } });
  await wait();
  // Nobody answered that yet, so it becomes the next request.
  const starts = log.filter(([name]) => name === "turn/start");
  assert.equal(starts.length, 2);
  assert.equal(starts[1][1].input.at(-1).text, "usa letra maiúscula");
  assert.ok(!names().includes("done"));
});

test("saying stop during a task reaches Stop at once", async (t) => {
  const { client, log, hear } = conversation(t);
  await client.ask("preenche o nome");
  await hear("Pare!");
  assert.deepEqual(log.at(-1), ["workflow", "Pare!"]);
  assert.equal(client.takeNotes(), "");
});

test("when it isn't working, speech starts a request as before", async (t) => {
  const { log, hear, names } = conversation(t);
  await hear("qual é o título desta página?");
  assert.ok(names().includes("cancel"));
  assert.equal(
    log.find(([name]) => name === "turn/start")[1].input.at(-1).text,
    "qual é o título desta página?",
  );
});

test("sentences are spoken once, without markup, and before each step", async (t) => {
  const said = [];
  const talker = new Talker((text) => said.push(text));
  talker.add("Vou abrir o **menu");
  talker.add("**. Depois ");
  talker.add("salvo\n- item");
  talker.flush();
  assert.deepEqual(said, ["Vou abrir o menu.", "Depois salvo", "item"]);
  const { client, log, event } = conversation(t);
  await client.ask("salva");
  await event("item/agentMessage/delta", { delta: "Vou salvar" });
  await event(
    "item/tool/call",
    {
      tool: "desktop",
      arguments: { steps: [{ action: "wait", effect: "none" }] },
    },
    "c1",
  );
  await event("item/agentMessage/delta", { delta: "Salvei." });
  await event("turn/completed", { turn: { status: "completed" } });
  assert.deepEqual(
    log.filter(([name]) => name === "say").map(([, text]) => text),
    ["Vou salvar", "Salvei."],
  );
  assert.deepEqual(log.at(-1), ["done", "Salvei."]);
});

test("a missing Antigravity is installed from Google's own package", async (t) => {
  agent(t);
  let run;
  const child = new EventEmitter();
  const done = install((program, args) => {
    run = [program, ...args].join(" ");
    return child;
  });
  child.emit("exit", 0);
  await done;
  assert.match(
    run,
    /^winget install --id Google\.AntigravityCLI --exact --source winget/,
  );
  await assert.rejects(
    install(() => {
      const broken = new EventEmitter();
      setImmediate(() => broken.emit("error", Error("ENOENT")));
      return broken;
    }),
    /Install the Antigravity CLI/,
  );
});
