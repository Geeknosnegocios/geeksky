const test = require("node:test");
const assert = require("node:assert/strict");
const { GeminiAccount } = require("../app/antigravity");
const { safeLink, validate } = require("../app/commands");

function client(act) {
  class Quiet {
    sessionId = "s";
    open = async () => "gemini";
    request = async () => ({ turn: { id: "t" } });
    sent = [];
    send(msg) {
      this.sent.push(msg);
    }
    close() {}
  }
  const errors = [];
  const nothing = () => {};
  const gemini = new GeminiAccount(
    "",
    {
      status: nothing,
      arm: nothing,
      cancel: nothing,
      prepare: nothing,
      frame: async () => "data:image/jpeg;base64,AAAA",
      act,
      error: (message) => errors.push(message),
    },
    Quiet,
  );
  const call = async (id) => {
    await gemini
      .receive({
        id,
        method: "item/tool/call",
        params: {
          threadId: "s",
          turnId: "t",
          tool: "desktop",
          arguments: { steps: [{ action: "wait", effect: "none" }] },
        },
      })
      .catch((error) => errors.push(error.message));
    return gemini.server.sent.at(-1)?.result;
  };
  return { gemini, call, errors };
}

test("a screen that moved on makes it look again, not give up", async (t) => {
  let fail = true;
  const { gemini, call, errors } = client(async () => {
    if (fail) throw Error("Paused · The target changed. Ask again.");
    return "Executed";
  });
  t.after(() => gemini.close());
  await gemini.ask("abre o edge");
  const first = await call("a");
  assert.equal(first.success, true);
  assert.match(first.contentItems[0].text, /Look at the new screen/);
  fail = false;
  assert.match((await call("b")).contentItems[0].text, /Executed/);
  assert.deepEqual(errors, []);
});

test("it doesn't look again forever", async (t) => {
  const { gemini, call, errors } = client(async () => {
    throw Error("Paused · Waiting for a new screen.");
  });
  t.after(() => gemini.close());
  await gemini.ask("abre o edge");
  for (const id of ["a", "b", "c"]) await call(id);
  assert.deepEqual(errors, []);
  await call("d");
  assert.deepEqual(errors, ["Paused · Waiting for a new screen."]);
});

test("using the computer meanwhile makes it look again", async (t) => {
  const { gemini, call, errors } = client(async () => {
    throw Error("Paused · You took control");
  });
  t.after(() => gemini.close());
  await gemini.ask("abre o edge");
  const { success, contentItems } = await call("a");
  assert.equal(success, true);
  assert.match(contentItems[0].text, /also using the computer/);
  assert.deepEqual(errors, []);
});

test("only plain web addresses open, and only searches carry a query", () => {
  for (const good of [
    "https://www.youtube.com/@GeekNosNegocios/videos",
    "https://www.youtube.com/results?search_query=geek",
    "https://studio.youtube.com/",
  ])
    assert.ok(safeLink(good), good);
  for (const bad of [
    "http://example.com",
    "javascript:alert(1)",
    "file:///C:/Windows",
    "https://user:pass@example.com",
    "https://example.com/?q=segredo",
    "https://example.com:8443/",
    "https://192.168.0.1/",
    "https://localhost/",
    "https://example.com/" + "a".repeat(80),
    "ms-settings:",
  ])
    assert.equal(safeLink(bad), null, bad);
  assert.equal(
    validate([
      { action: "open", text: "https://youtube.com", effect: "none" },
    ])[0].text,
    "https://youtube.com/",
  );
});
