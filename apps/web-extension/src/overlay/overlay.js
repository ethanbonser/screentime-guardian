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

function sendMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (reply) => resolve(reply));
  });
}

export function mountLockOverlay(root = document.getElementById("sg-lock-overlay")) {
  if (!root) return;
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
    const remEl = root.querySelector("#sg-ov-remaining");
    const fillEl = root.querySelector("#sg-ov-fill");
    const claimBtn = root.querySelector("#sg-ov-claim");
    if (remEl) remEl.textContent = `${active.label} — ${remaining}s lockout remaining`;
    if (fillEl) fillEl.style.width = `${pct}%`;
    if (claimBtn) claimBtn.disabled = !ready;
  }

  function renderMediaElement() {
    const slot = root.querySelector("#sg-ov-media-slot");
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

  function renderShell() {
    const { remaining, pct, ready } = getProgress();

    root.innerHTML = `
      <div class="sg-ov-panel">
        <h2 style="margin:0 0 6px;color:#fecaca;">00:00:00 — Screentime Locked</h2>
        <p style="margin:0;color:#cbd5e1;font-size:0.9rem;">
          Choose a recovery activity below. Minimum duration lockouts prevent rushing or skipping.
        </p>
        <p id="sg-ov-error" style="color:#fca5a5;margin:8px 0 0;font-size:0.85rem;" hidden></p>

        <div class="sg-ov-grid">
          ${CHOICES.map(
            (c) => `
            <button type="button" class="sg-ov-card" data-choice="${c.choice}">
              <strong>${c.label}</strong>
              <div style="font-size:0.8rem;color:#a5b4fc;">Min ${c.minSeconds}s${c.minInteractions ? ` · ${c.minInteractions} taps` : ""}</div>
            </button>
          `
          ).join("")}
        </div>

        ${
          active
            ? `
          <div style="margin-top:16px;padding:14px;border-radius:14px;background:rgba(2,6,23,0.75);display:grid;gap:10px;">
            <div id="sg-ov-remaining"><strong>${active.label}</strong> — ${remaining}s lockout remaining</div>
            <div class="sg-ov-bar"><div class="sg-ov-fill" id="sg-ov-fill" style="width:${pct}%;"></div></div>
            ${
              active.choice === "media_message"
                ? `
              <input type="file" id="sg-ov-file" accept="video/*,audio/*" />
              <div id="sg-ov-media-slot"></div>
            `
                : ""
            }
            ${
              active.choice === "brain_game"
                ? `<button type="button" id="sg-ov-tap" class="sg-ov-btn" style="background:#6366f1;color:#fff;justify-self:start;">
                    Memory Step (${interactions}/${active.minInteractions})
                   </button>`
                : ""
            }
            <div style="display:flex;justify-content:flex-end;">
              <button type="button" id="sg-ov-claim" class="sg-ov-btn" ${ready ? "" : "disabled"}>
                Claim +30m
              </button>
            </div>
          </div>
        `
            : ""
        }
      </div>
    `;

    const errEl = root.querySelector("#sg-ov-error");
    if (errEl && errorNotice) {
      errEl.textContent = errorNotice;
      errEl.hidden = false;
    }

    renderMediaElement();

    root.querySelectorAll("[data-choice]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const choice = btn.getAttribute("data-choice");
        const base = CHOICES.find((c) => c.choice === choice);
        const nextId = `ext-${Date.now()}`;
        errorNotice = "";

        const reply = await sendMsg({ type: "startActivity", activityId: nextId, choice });
        if (reply && !reply.ok) {
          errorNotice = reply.error || "Could not start activity.";
          renderShell();
          return;
        }

        const minSec =
          reply?.ok && typeof reply.minDurationSeconds === "number"
            ? reply.minDurationSeconds
            : base.minSeconds;

        // Set startedAt only AFTER the engine confirms startActivity
        startedAt = Date.now();
        activityId = nextId;
        interactions = 0;
        active = { ...base, minSeconds: minSec };
        renderShell();
      });
    });

    const fileInput = root.querySelector("#sg-ov-file");
    if (fileInput) {
      fileInput.addEventListener("change", (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (mediaUrl) URL.revokeObjectURL(mediaUrl);
        mediaUrl = URL.createObjectURL(file);
        mediaType = file.type.startsWith("video/") ? "video" : "audio";
        renderMediaElement();
      });
    }

    const tapBtn = root.querySelector("#sg-ov-tap");
    if (tapBtn) {
      tapBtn.addEventListener("click", () => {
        interactions += 1;
        if (active) {
          tapBtn.textContent = `Memory Step (${interactions}/${active.minInteractions})`;
        }
        updateTickOnly();
      });
    }

    const claimBtn = root.querySelector("#sg-ov-claim");
    if (claimBtn) {
      claimBtn.addEventListener("click", async () => {
        const reply = await sendMsg({ type: "claimReward", activityId, interactions });
        if (reply && (!reply.ok || !reply.granted)) {
          const reason = reply.reason || reply.error || "Cannot claim yet.";
          errorNotice = reason;
          if (DEAD_SESSION_REASONS.has(reason)) {
            active = null;
            activityId = "";
          }
          renderShell();
        }
        // On granted:true, the background removes the overlay on unlock.
      });
    }
  }

  renderShell();
  const interval = setInterval(() => {
    if (!document.body.contains(root)) {
      clearInterval(interval);
      return;
    }
    if (active) updateTickOnly();
  }, 1000);
}
