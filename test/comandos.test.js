const test = require("node:test");
const assert = require("node:assert/strict");
const { local, validate } = require("../app/commands");

test("everyday Portuguese requests run without an AI", () => {
  for (const [text, action, value] of [
    ["Abre o Edge.", "open", "edge"],
    ["abre aí o edge por favor", "open", "edge"],
    ["Abra a calculadora", "open", "calculator"],
    ["abre o bloco de notas", "open", "notepad"],
    ["abre o YouTube", "open", "https://www.youtube.com/"],
    ["Abre o YouTube Studio.", "open", "https://studio.youtube.com/"],
    [
      "abre o gerenciador de anúncios",
      "open",
      "https://adsmanager.facebook.com/",
    ],
    ["entra no Gmail", "open", "https://mail.google.com/"],
    ["vai no instagram", "open", "https://www.instagram.com/"],
    ["Geeksky, abre o WhatsApp", "open", "whatsapp"],
    ["nova aba", "press", "primary+t"],
    ["Fecha essa aba.", "press", "primary+w"],
    ["volta", "press", "alt+left"],
    ["atualiza a página", "press", "primary+r"],
    ["desce", "press", "pagedown"],
  ]) {
    const step = local(text, "pt-BR", "win32");
    assert.deepEqual(step, { action, text: value }, text);
    // The desktop accepts every one of them.
    if (process.platform === "win32") assert.ok(validate([step]), text);
  }
});

test("anything more than that goes to the AI", () => {
  for (const text of [
    "abre o edge no meu canal do YouTube",
    "abre o arquivo que eu baixei ontem",
    "não abre o edge",
    "volta naquele vídeo do café",
    "copia o número do pedido",
    "fecha tudo",
    "desce e clica em salvar",
    "abre o site do banco",
  ])
    assert.equal(local(text, "pt-BR", "win32"), undefined, text);
  assert.equal(local("nova aba", "es", "win32"), undefined);
});
