const test = require("node:test");
const assert = require("node:assert/strict");
const { Conversation } = require("../app/talk");

function turn(errors) {
  const talk = Object.create(Conversation.prototype);
  const view = {
    async act() {
      const error = errors.shift();
      if (error) throw Error(error);
      return "Executed";
    },
  };
  talk.lookAgain({ view });
  return () => view.act([{ action: "type", text: "hi" }]);
}

test("the AI carries on while the person keeps using the computer", async () => {
  const act = turn(Array(12).fill("Paused · You took control"));
  for (let i = 0; i < 12; i++) assert.match(await act(), /also using/);
  assert.equal(await act(), "Executed");
});

test("it doesn’t try forever, and other failures still stop it", async () => {
  const act = turn(Array(13).fill("Paused · You took control"));
  for (let i = 0; i < 12; i++) await act();
  await assert.rejects(act(), /You took control/);
  await assert.rejects(turn(["Cancelled"])(), /Cancelled/);
  await assert.rejects(
    turn(["Paused · That action had no visible effect."])(),
    /no visible effect/,
  );
});

test("keys for another window ask for a click first", async () => {
  const act = turn([
    "Paused · Click the window on the shared screen, then carry on.",
  ]);
  assert.match(await act(), /then type/);
});
