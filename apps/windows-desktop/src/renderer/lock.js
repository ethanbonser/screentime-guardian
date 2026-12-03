const CHOICES = [
  { choice: "chore", label: "Common Chore", minSeconds: 300, minInteractions: 0 },
  { choice: "activity", label: "Common Activity", minSeconds: 300, minInteractions: 0 },
  { choice: "break", label: "Recommended Break", minSeconds: 180, minInteractions: 0 },
  { choice: "media_message", label: "Family / Friend Media", minSeconds: 60, minInteractions: 0 },
  { choice: "brain_game", label: "Working Memory Game", minSeconds: 90, minInteractions: 5 },
];

const DEAD_SESSION_REASONS = new Set([
  "activity_invalid",
  "unknown_activity",
  "activity_session_lost",
]);

const CLAIM_MARGIN_SECONDS = 1;

const root = document.getElementById("sg-lock-root");
let active = null;
let activityId = "";
let startedAt = 0;
let interactions = 0;
let mediaUrl = null;
let mediaType = "audio";
let errorNotice = "";

function getProgress() {
  if (!active) {
    return { elapsed: 0, remaining: 0, pct: 0, ready: false };
  }
  const required = active.minSeconds + CLAIM_MARGIN_SECONDS;
  const elapsed = Math.floor((Date.now() - startedAt) / 1000);
  const remaining = Math.max(0, required - elapsed);
  const pct = Math.min(100, Math.round((elapsed / Math.max(1, required)) * 100));
  const ready = elapsed >= required && interactions >= active.minInteractions;
  return { elapsed, remaining, pct, ready };
}

function updateTickOnly() {
  if (!active) return;
  const { remaining, pct, ready } = getProgress();
  const remEl = root.querySelector("#sg-desk-remaining");
  const fillEl = root.querySelector("#sg-desk-fill");
  const claimBtn = root.querySelector("#sg-desk-claim");
  if (remEl) remEl.textContent = `${active.label} — ${remaining}s remaining`;
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (claimBtn) claimBtn.disabled = !ready;
}

function renderShell() {
  const { remaining, pct, ready } = getProgress();

  root.innerHTML = `
    <h1 style="margin:0 0 6px;color:#fecaca;">00:00:00 — Screentime Locked</h1>
    <p style="margin:0;color:#cbd5e1;">
      Select one recovery option below. Minimum lockout timers prevent rushing or skipping.
    </p>
    <p id="sg-desk-error" style="color:#fca5a5;margin:8px 0 0;" hidden></p>

    <div class="choices">
      ${CHOICES.map(
        (c) => `
        <button type="button" class="choice-btn" data-choice="${c.choice}">
          <strong>${c.label}</strong>
          <div style="font-size:0.82rem;color:#a5b4fc;">Min ${c.minSeconds}s${c.minInteractions ? ` · ${c.minInteractions} moves` : ""}</div>
        </button>
      `
      ).join("")}
    </div>

    ${
      active
        ? `
      <div class="session">
        <div id="sg-desk-remaining"><strong>${active.label}</strong> — ${remaining}s remaining</div>
        <div class="track"><div class="fill" id="sg-desk-fill" style="width:${pct}%;"></div></div>

        ${
          active.choice === "media_message"
            ? `
          <input type="file" id="sg-desk-media" accept="video/*,audio/*" />
          <div id="sg-desk-media-slot"></div>
        `
            : ""
        }

        ${
          active.choice === "brain_game"
            ? `
          <div id="sg-desk-mem-count">Memory interactions: ${interactions} / ${active.minInteractions}</div>
          <div class="memory-grid">
            ${Array.from({ length: 8 })
              .map((_, i) => `<button type="button" class="tile" data-tile="${i}">✦</button>`)
              .join("")}
          </div>
        `
            : ""
        }

        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn" id="sg-desk-claim" ${ready ? "" : "disabled"}>
            Claim +30m Reward
          </button>
        </div>
      </div>
    `
        : ""
    }
  `;

  const errEl = root.querySelector("#sg-desk-error");
  if (errEl && errorNotice) {
    errEl.textContent = errorNotice;
    errEl.hidden = false;
  }

  renderMediaElement();

  root.querySelectorAll("[data-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const choice = btn.getAttribute("data-choice");
      const base = CHOICES.find((c) => c.choice === choice);
      const nextId = `desk-${Date.now()}`;
      errorNotice = "";

      let minSec = base.minSeconds;
      if (window.guardian) {
        const reply = await window.guardian.startActivity({ activityId: nextId, choice });
        if (!reply?.ok) {
          errorNotice = reply?.reason || "Could not start activity.";
          renderShell();
          return;
        }
        if (typeof reply.minDurationSeconds === "number") {
          minSec = reply.minDurationSeconds;
        }
      }

      // Set startedAt only AFTER the engine confirms startActivity
      startedAt = Date.now();
      activityId = nextId;
      interactions = 0;
      active = { ...base, minSeconds: minSec };
      renderShell();
    });
  });

  const mediaInput = root.querySelector("#sg-desk-media");
  if (mediaInput) {
    mediaInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
      mediaUrl = URL.createObjectURL(file);
      mediaType = file.type.startsWith("video/") ? "video" : "audio";
      renderMediaElement();
    });
  }

  root.querySelectorAll("[data-tile]").forEach((tile) => {
    tile.addEventListener("click", () => {
      interactions += 1;
      const countEl = root.querySelector("#sg-desk-mem-count");
      if (countEl && active) {
        countEl.textContent = `Memory interactions: ${interactions} / ${active.minInteractions}`;
      }
      updateTickOnly();
    });
  });

  const claimBtn = root.querySelector("#sg-desk-claim");
  if (claimBtn) {
    claimBtn.addEventListener("click", async () => {
      if (!window.guardian) return;
      const reply = await window.guardian.claimReward({ activityId, interactions });
      if (!reply.granted) {
        errorNotice = reply.reason || "Cannot claim yet.";
        if (DEAD_SESSION_REASONS.has(reply.reason)) {
          active = null;
          activityId = "";
        }
        renderShell();
      }
    });
  }
}

function renderMediaElement() {
  const slot = root.querySelector("#sg-desk-media-slot");
  if (!slot || !mediaUrl) return;
  slot.innerHTML = "";
  const el = document.createElement(mediaType === "video" ? "video" : "audio");
  el.controls = true;
  el.src = mediaUrl;
  el.style.width = "100%";
  if (mediaType === "video") {
    el.style.maxHeight = "200px";
  }
  slot.appendChild(el);
}

renderShell();
setInterval(() => {
  if (active) updateTickOnly();
}, 1000);
