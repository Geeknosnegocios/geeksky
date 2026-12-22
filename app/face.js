// Geeksky's glasses. What the lenses show says what it's doing. The markup is
// constant, and the parts are styled in ui.css.
const lens = (x) =>
  `<circle class="rim" cx="${x}" cy="80" r="66"/>` +
  `<g class="bars"><rect x="${x - 30}" y="58" width="12" height="44" rx="6"/>` +
  `<rect x="${x - 6}" y="46" width="12" height="68" rx="6"/>` +
  `<rect x="${x + 18}" y="58" width="12" height="44" rx="6"/></g>` +
  `<path class="glad" d="M${x - 28} 90q28-34 56 0"/>`;
const glasses =
  lens(80) +
  lens(240) +
  '<path class="rim" stroke-linecap="round" d="M146 70q14-13 28 0"/>' +
  '<g class="eyes"><g class="blink"><circle cx="80" cy="80" r="21"/><circle cx="240" cy="80" r="21"/></g></g>' +
  '<path class="nose" d="m138 122 58 24-24 9-10 25z"/>';

class Face {
  constructor(host) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 320 184");
    svg.setAttribute("class", "face");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = glasses;
    host.replaceChildren(svg);
    this.svg = svg;
    this.set("idle");
  }
  // idle, listening, thinking, asking or done
  set(state) {
    if (this.svg.dataset.state === state) return;
    this.svg.dataset.state = state;
    if (state === "thinking") this.eyes(0, 0);
  }
  eyes(x, y) {
    this.svg.querySelector(".eyes").style.transform =
      `translate(${x}px,${y}px)`;
  }
  // Look towards a place in this window. It may lie outside of it.
  look(x, y) {
    const box = this.svg.getBoundingClientRect();
    const dx = x - box.left - box.width / 2;
    const dy = y - box.top - box.height * 0.43;
    const far = Math.hypot(dx, dy) || 1;
    const move = Math.min(far / 9, 24);
    this.eyes((dx / far) * move, (dy / far) * move);
  }
}
