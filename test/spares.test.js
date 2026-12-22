const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createSpares } = require("../app/controls/windows");

test("readers wait ready, answer once, and are replaced", async (t) => {
  let pid = 0;
  const children = [];
  const start = () => {
    const child = Object.assign(new EventEmitter(), {
      pid: ++pid,
      exitCode: null,
      stdin: new EventEmitter(),
      kill() {
        this.exitCode = 1;
        this.emit("close");
      },
    });
    children.push(child);
    return child;
  };
  const spares = createSpares(start, 2);
  t.after(() => spares.rest());
  spares.fill();
  assert.equal(children.length, 2);
  assert.equal(spares.take(), children[0]);
  assert.equal(spares.take(), children[1]);
  // Both are busy, so this one has to start now.
  assert.equal(spares.take(), children[2]);
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.equal(children.length, 5);
  // One that died meanwhile is never handed out.
  children[3].kill();
  assert.equal(spares.take(), children[4]);
  spares.rest();
  spares.fill();
  spares.rest();
  assert.ok(children.slice(5).every((child) => child.exitCode === 1));
});
