// How written text should sound. Only what goes to the voice changes.
const portuguese = [
  [/\bgeeksky\b/gi, "guik iscái"],
  [/\bgeeks?\b/gi, (word) => (/s$/i.test(word) ? "guiks" : "guik")],
  [/@/g, " arroba "],
  [/\s*&\s*/g, " e "],
  [/(\d)\s*%/g, "$1 por cento"],
];
const marks = {
  "–": "-",
  "‑": "-",
  "—": "-",
  _: " ",
  "“": '"',
  "”": '"',
  "‘": "'",
  "’": "'",
  "´": "'",
  "`": "'",
  "[": " ",
  "]": " ",
  "|": " ",
  "/": " ",
  "#": " ",
  "→": " ",
  "←": " ",
  "\\": " ",
};
function spokenText(text, lang) {
  if (lang === "pt")
    for (const [written, said] of portuguese)
      text = text.replace(written, said);
  text = text
    .normalize("NFKD")
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\uFE0F/gu, "")
    .replace(/[–‑—_“”‘’´`[\]|/#→←\\]/g, (mark) => marks[mark])
    .replace(/ ([,.!?;:'])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[.!?;:,'")}…]$/.test(text)) text += ".";
  return `<${lang}>${text}</${lang}>`;
}
module.exports = { spokenText };
