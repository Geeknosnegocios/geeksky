const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { OpenCode } = require("../app/opencode");

const wait = () => new Promise((resolve) => setTimeout(resolve, 20));

test("OpenCode only gets the screen tool, and its token stays out of sight", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-"));
  const name = process.platform === "win32" ? "opencode.exe" : "opencode";
  fs.writeFileSync(path.join(dir, name), "");
  const { PATH } = process.env;
  process.env.PATH = dir;
  t.after(() => {
    process.env.PATH = PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill() {},
  });
  const sent = [];
  const say = (msg) => child.stdout.write(JSON.stringify(msg) + "\n");
  child.stdin.on("data", (data) => {
    for (const line of String(data).trim().split("\n")) {
      const msg = JSON.parse(line);
      sent.push(msg);
      if (msg.method === "session/new")
        say({
          id: msg.id,
          result: {
            sessionId: "s",
            configOptions: [
              {
                id: "model",
                currentValue: "b/two",
                options: [
                  { value: "a/one", name: "One" },
                  { value: "b/two", name: "Two" },
                  { value: "../../x y", name: "Bad" },
                ],
              },
            ],
          },
        });
      else if (msg.method) say({ id: msg.id, result: {} });
    }
  });
  let args;
  const client = new OpenCode((program, given) => {
    args = given;
    return child;
  });
  t.after(() => client.close());
  const tool = { name: "desktop", description: "d", parameters: {} };
  assert.equal(await client.open(tool, "rules", ""), "b/two");
  const config = JSON.parse(
    fs.readFileSync(path.join(client.cwd, "opencode.json"), "utf8"),
  );
  // The last match wins, so everything is off except this one.
  assert.deepEqual(config.permissions[0], {
    action: "*",
    resource: "*",
    effect: "deny",
  });
  assert.deepEqual(
    config.permissions.filter((p) => p.effect !== "deny"),
    [{ action: "geeksky_desktop", resource: "*", effect: "allow" }],
  );
  assert.ok(config.permissions.some((p) => p.action === "shell"));
  assert.equal(config.mcp.servers.geeksky.codemode, false);
  assert.ok(!args.join(" ").includes(client.tools.token));
  assert.equal(sent.at(-1).params.value, "b/two");
  // Anything that asks is refused.
  say({
    id: "q",
    method: "session/request_permission",
    params: {
      options: [
        { optionId: "yes", kind: "allow_once" },
        { optionId: "no", kind: "reject_once" },
      ],
    },
  });
  await wait();
  assert.equal(sent.at(-1).result.outcome.optionId, "no");
});
