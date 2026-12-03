import { formatSeconds } from "../domainPreview.js";

const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];

/**
 * Movable, scalable HH:MM:SS corner timer widget.
 * Supports pointer drag across corners (auto-snaps on release), quick corner buttons,
 * and scale controls (0.6x - 2.0x), with distinct allowed/warning/locked colors.
 */
export function createCornerTimerWidget(container, { onCornerChange, onScaleChange, onOpenLock }) {
  let corner = "bottom-right";
  let scale = 1.0;
  let status = "allowed";
  let remainingSeconds = 1500;
  let dragOffset = null;

  function applyPosition(el) {
    const pad = 16;
    el.style.transformOrigin = corner.replace("-", " ");
    el.style.transform = `scale(${scale.toFixed(2)})`;

    if (dragOffset) {
      el.style.left = `${dragOffset.x}px`;
      el.style.top = `${dragOffset.y}px`;
      el.style.right = "auto";
      el.style.bottom = "auto";
      return;
    }

    el.style.top = corner.startsWith("top") ? `${pad}px` : "auto";
    el.style.bottom = corner.startsWith("bottom") ? `${pad}px` : "auto";
    el.style.left = corner.endsWith("left") ? `${pad}px` : "auto";
    el.style.right = corner.endsWith("right") ? `${pad}px` : "auto";
  }

  function snapToNearestCorner(centerX, centerY) {
    const isTop = centerY < window.innerHeight / 2;
    const isLeft = centerX < window.innerWidth / 2;
    corner = `${isTop ? "top" : "bottom"}-${isLeft ? "left" : "right"}`;
    dragOffset = null;
    onCornerChange?.(corner);
    render();
  }

  function render() {
    const statusLabel =
      status === "allowed" ? "Allowed" : status === "warning" ? "Warning" : "Locked";

    container.innerHTML = `
      <aside
        class="sg-corner-widget"
        data-status="${status}"
        data-corner="${corner}"
        aria-label="Screentime corner timer"
      >
        <div class="sg-widget-drag-handle" id="sg-widget-handle" title="Drag to any corner">
          <span><span class="sg-status-dot"></span>${statusLabel}</span>
          <span>⋮⋮ ${corner}</span>
        </div>

        <div class="sg-widget-time" id="sg-widget-time">${formatSeconds(remainingSeconds)}</div>

        <div class="sg-widget-controls">
          <div style="display:flex;align-items:center;gap:4px;">
            <button type="button" class="sg-mini-btn" id="sg-scale-down" aria-label="Decrease widget size">-</button>
            <span class="sg-hint" style="min-width:34px;text-align:center;">${Math.round(scale * 100)}%</span>
            <button type="button" class="sg-mini-btn" id="sg-scale-up" aria-label="Increase widget size">+</button>
          </div>

          <div class="sg-corner-grid" role="group" aria-label="Snap to corner">
            ${CORNERS.map(
              (c) => `
              <button
                type="button"
                class="sg-corner-dot-btn ${c === corner ? "is-active" : ""}"
                data-snap-corner="${c}"
                title="Snap to ${c}"
                aria-label="Snap widget to ${c}"
              ></button>
            `
            ).join("")}
          </div>

          ${
            status === "locked"
              ? `<button type="button" class="sg-mini-btn" id="sg-widget-unlock">Unlock</button>`
              : ""
          }
        </div>
      </aside>
    `;

    const widgetEl = container.querySelector(".sg-corner-widget");
    applyPosition(widgetEl);

    const handle = container.querySelector("#sg-widget-handle");
    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const rect = widgetEl.getBoundingClientRect();
      const shiftX = e.clientX - rect.left;
      const shiftY = e.clientY - rect.top;
      handle.setPointerCapture(e.pointerId);

      const onMove = (ev) => {
        dragOffset = {
          x: Math.max(8, Math.min(window.innerWidth - rect.width - 8, ev.clientX - shiftX)),
          y: Math.max(8, Math.min(window.innerHeight - rect.height - 8, ev.clientY - shiftY)),
        };
        applyPosition(widgetEl);
      };

      const onUp = (ev) => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        const finalRect = widgetEl.getBoundingClientRect();
        snapToNearestCorner(
          finalRect.left + finalRect.width / 2,
          finalRect.top + finalRect.height / 2
        );
      };

      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
    });

    container.querySelector("#sg-scale-down").addEventListener("click", () => {
      scale = Math.max(0.6, Math.round((scale - 0.15) * 100) / 100);
      onScaleChange?.(scale);
      render();
    });

    container.querySelector("#sg-scale-up").addEventListener("click", () => {
      scale = Math.min(2.0, Math.round((scale + 0.15) * 100) / 100);
      onScaleChange?.(scale);
      render();
    });

    container.querySelectorAll("[data-snap-corner]").forEach((btn) => {
      btn.addEventListener("click", () => {
        corner = btn.getAttribute("data-snap-corner");
        dragOffset = null;
        onCornerChange?.(corner);
        render();
      });
    });

    const unlockBtn = container.querySelector("#sg-widget-unlock");
    if (unlockBtn) {
      unlockBtn.addEventListener("click", () => onOpenLock?.());
    }
  }

  render();

  return {
    update(next) {
      let needsFullRender = false;
      if (next.status && next.status !== status) {
        status = next.status;
        needsFullRender = true;
      }
      if (typeof next.remainingSeconds === "number") {
        remainingSeconds = next.remainingSeconds;
      }
      if (needsFullRender) {
        render();
      } else {
        const timeEl = container.querySelector("#sg-widget-time");
        if (timeEl) timeEl.textContent = formatSeconds(remainingSeconds);
      }
    },
  };
}
