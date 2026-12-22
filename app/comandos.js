// Everyday requests in Portuguese that need no AI. Only a whole sentence counts,
// so "abre o edge no meu canal" still goes to the AI.
const programs = {
  calculator: "calculadora",
  notepad: "bloco de notas|notepad",
  files: "explorador(?: de arquivos)?|meus arquivos|arquivos|explorer",
  settings: "configurações(?: do windows)?|ajustes",
  camera: "câmera|camera",
  calendar: "calendário|agenda",
  browser: "navegador|internet",
  chrome: "(?:google )?chrome|chromo",
  edge: "(?:microsoft )?edge|edgi|éd[gj]e?",
  word: "word",
  excel: "excel",
  vscode: "vs ?code|visual studio code",
  whatsapp: "(?:whats ?app|zap|whats|zapzap)",
  teams: "teams",
  spotify: "spotify",
  slack: "slack",
  desktop: "área de trabalho",
  downloads: "downloads?|pasta (?:de )?downloads?",
  documents: "(?:pasta (?:de )?|meus )?documentos",
  pictures: "(?:pasta (?:de )?|minhas )?(?:imagens|fotos)",
  videos: "pasta (?:de )?vídeos|meus vídeos",
};
const sites = {
  "https://www.youtube.com/": "you ?tube",
  "https://studio.youtube.com/": "you ?tube studio|estúdio do you ?tube",
  "https://www.google.com/": "google",
  "https://mail.google.com/": "g-?mail|meu e-?mail",
  "https://drive.google.com/": "(?:google )?drive",
  "https://docs.google.com/spreadsheets/":
    "(?:google )?planilhas|google sheets",
  "https://calendar.google.com/": "google (?:agenda|calendar)",
  "https://ads.google.com/": "google ads",
  "https://analytics.google.com/": "google analytics|analytics",
  "https://tagmanager.google.com/": "(?:google )?tag manager|gtm",
  "https://adsmanager.facebook.com/":
    "gerenciador(?: de anúncios)?|meta ads|facebook ads",
  "https://business.facebook.com/": "business manager|meta business",
  "https://www.facebook.com/": "facebook|face",
  "https://www.instagram.com/": "instagram|insta",
  "https://web.whatsapp.com/": "whats ?app web",
  "https://www.linkedin.com/": "linkedin",
  "https://www.tiktok.com/": "tik ?tok",
  "https://github.com/": "git ?hub",
  "https://chatgpt.com/": "chat ?gpt",
  "https://claude.ai/": "claude|cloud ia",
  "https://gemini.google.com/": "gemini",
};
// Ctrl+W and Ctrl+S may cost something, and go through the usual review.
const chords = {
  "primary+t":
    "(?:abre|abra|abrir|cria)(?: uma)? (?:nova aba|aba nova)|nova aba",
  "primary+w": "(?:fecha|feche|fechar)(?: (?:a|essa|esta))? aba",
  "primary+shift+t": "(?:reabre|reabra|reabrir) (?:a )?aba",
  "ctrl+tab": "próxima aba|(?:vai|passa) (?:pra|para a) próxima aba",
  "ctrl+shift+tab":
    "aba anterior|volta (?:uma|a) aba|(?:vai|volta) (?:pra|para a) aba anterior",
  "alt+left": "volta(?:r)?(?: (?:a |uma )?página)?|página anterior",
  "alt+right": "avança(?:r)?(?: (?:a |uma )?página)?",
  "primary+r":
    "(?:atualiza|atualize|recarrega|recarregue)(?: (?:a|essa) página)?",
  "primary+c": "(?:copia|copie|copiar)(?: isso)?",
  "primary+z": "(?:desfaz|desfaça|desfazer)(?: isso)?",
  "primary+a": "(?:seleciona|selecione|selecionar) tudo",
  "primary+=": "(?:aumenta|aumente|mais) (?:o )?zoom",
  "primary+-": "(?:diminui|diminua|menos) (?:o )?zoom",
  "primary+0": "zoom normal",
  escape: "(?:aperta|aperte) (?:o )?esc",
  pagedown:
    "(?:desce|desça|desci)(?: (?:a|uma) (?:página|tela))?|(?:mais )?(?:pra|para) baixo",
  pageup:
    "(?:sobe|suba)(?: (?:a|uma) (?:página|tela))?|(?:mais )?(?:pra|para) cima",
  "primary+home":
    "(?:vai (?:pro|para o) )?(?:topo|começo|início)(?: da página)?",
  "primary+end": "(?:vai (?:pro|para o) )?(?:fim|final)(?: da página)?",
};
const table = (names) =>
  Object.entries(names).map(([value, words]) => [
    value,
    RegExp(`^(?:${words})$`, "u"),
  ]);
const [apps, pages, keys] = [programs, sites, chords].map(table);
const open =
  /^(?:abre|abra|abrir|abri|entra|entre|vai (?:pro|pra|para o|para a|no|na)|me leva (?:pro|pra))(?: aí)?(?: (?:o|a|os|as|meu|minha|no|na))? (.+)$/u;

function comando(input) {
  const text = input
    .normalize("NFC")
    .toLowerCase()
    .replace(/[.!?…]+$/u, "")
    .replace(/,/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:ei|oi|ok|hey) )?(?:geek|guik|gik) ?sky /u, "")
    .replace(/^(?:por favor|então|agora|beleza|vai(?= abr)|bora|aí) /u, "")
    .replace(/(?: (?:por favor|aí|agora|pra mim|para mim|rapidinho))+$/u, "");
  const key = keys.find(([, words]) => words.test(text));
  if (key) return { action: "press", text: key[0] };
  const name = open.exec(text)?.[1];
  if (!name) return;
  const found = (list) => list.find(([, words]) => words.test(name))?.[0];
  const target = found(apps) || found(pages);
  if (target) return { action: "open", text: target };
}
module.exports = { comando };
