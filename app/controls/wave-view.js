// Draws the glasses and the microphone level on the question. It has no access
// to the answer.
new Face(document.getElementById("face")).set("asking");
const view = new Wave(document.getElementById("wave"));
document.addEventListener("level", (event) => {
  view.start();
  view.set(event.detail);
});
