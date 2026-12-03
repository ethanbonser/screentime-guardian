const widgetEl = document.getElementById("sg-desk-widget");
const timeEl = document.getElementById("sg-desk-time");
const statusEl = document.getElementById("sg-desk-status");
const scaleLabel = document.getElementById("sg-scale-label");

const BASE_WIDGET_WIDTH = 220;

function getDerivedScale() {
  const raw = window.innerWidth / BASE_WIDGET_WIDTH;
  return Math.max(0.6, Math.min(3.0, Math.round(raw * 100) / 100));
}

function syncScaleLabel() {
  const scale = getDerivedScale();
  scaleLabel.textContent = `${Math.round(scale * 100)}%`;
}

function applySnapshot(snap) {
  if (!snap) return;
  widgetEl.setAttribute("data-status", snap.state.status);
  timeEl.textContent = snap.display;
  statusEl.textContent =
    snap.state.status === "allowed"
      ? "Allowed"
      : snap.state.status === "warning"
        ? "Warning"
        : "Locked";
}

function stepScale(delta) {
  const next = Math.max(0.6, Math.min(3.0, Math.round((getDerivedScale() + delta) * 100) / 100));
  window.guardian?.setWidgetScale(next);
}

document.getElementById("sg-scale-down").addEventListener("click", () => stepScale(-0.15));
document.getElementById("sg-scale-up").addEventListener("click", () => stepScale(0.15));

document.querySelectorAll("[data-corner]").forEach((btn) => {
  btn.addEventListener("click", () => {
    window.guardian?.snapWidgetToCorner(btn.getAttribute("data-corner"));
  });
});

window.addEventListener("resize", syncScaleLabel);
syncScaleLabel();

if (window.guardian) {
  window.guardian.getState().then(applySnapshot);
  window.guardian.onState(applySnapshot);
}
