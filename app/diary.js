// What Geeksky did and how long it took, to find out why something went wrong.
// Never words, pictures, names of windows or anything typed.
const fs = require("node:fs");
let file = null;
function keepDiary(path) {
  file = path;
  try {
    if (fs.statSync(path).size > 500000) fs.renameSync(path, path + ".old");
  } catch {
    // There is no diary yet.
  }
}
function note(event, detail = "") {
  if (!file) return;
  const time = new Date().toISOString().slice(0, 23);
  fs.appendFile(file, `${time} ${event} ${detail}`.trim() + "\n", () => {});
}
module.exports = { keepDiary, note };
