import { ACTIVITY_REQUIREMENTS, formatSeconds, REWARD_MINUTES_GRANT } from "../domainPreview.js";

const MEMORY_SYMBOLS = ["🌿", "🌙", "⭐", "🎧", "🌿", "🌙", "⭐", "🎧"];

/**
 * Full-screen blurred lockout view at 00:00:00 with 5 recovery choices,
 * visible anti-cheat countdown lockouts, media upload/player, and working memory game.
 */
export function createLockScreenHub(container, { onRewardGranted }) {
  let isOpen = false;
  let rewardsClaimedToday = 0;
  let maxDailyRewards = 3;

  let activeChoice = null;
  let startedAtMs = 0;
  let minDurationSeconds = 0;
  let interactions = 0;
  let uploadedMediaUrl = null;
  let uploadedMediaType = "audio";
  let statusNotice = "";
  let tickTimer = null;

  // Memory game state
  let cards = [];
  let flipped = [];
  let matched = new Set();

  function resetMemoryGame() {
    cards = [...MEMORY_SYMBOLS].sort(() => Math.random() - 0.5);
    flipped = [];
    matched = new Set();
  }

  function startChoice(choiceKey) {
    const req = ACTIVITY_REQUIREMENTS[choiceKey];
    activeChoice = req;
    startedAtMs = Date.now();
    minDurationSeconds = req.minDurationSeconds;
    interactions = 0;
    statusNotice = "";
    if (choiceKey === "brain_game") {
      resetMemoryGame();
    }
    ensureTick();
    render();
  }

  function ensureTick() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      if (!isOpen || !activeChoice) return;
      updateCountdownOnly();
    }, 500);
  }

  function getProgress() {
    if (!activeChoice) return { elapsed: 0, remaining: 0, pct: 0, ready: false };
    const elapsed = Math.floor((Date.now() - startedAtMs) / 1000);
    const remaining = Math.max(0, minDurationSeconds - elapsed);
    const pct = Math.min(100, Math.round((elapsed / Math.max(1, minDurationSeconds)) * 100));
    const interactionsOk = interactions >= (activeChoice.minInteractions || 0);
    return { elapsed, remaining, pct, ready: remaining === 0 && interactionsOk, interactionsOk };
  }

  function updateCountdownOnly() {
    const prog = getProgress();
    const fill = container.querySelector("#sg-lockout-fill");
    const text = container.querySelector("#sg-lockout-remaining");
    const note = container.querySelector("#sg-anticheat-note");
    const claimBtn = container.querySelector("#sg-claim-reward-btn");
    if (fill) fill.style.width = `${prog.pct}%`;
    if (text) text.textContent = formatSeconds(prog.remaining);
    if (note) {
      note.className = `sg-anticheat-note ${prog.ready ? "is-ready" : ""}`;
      note.textContent = prog.ready
        ? `Minimum time & activity checks complete! Claim +${REWARD_MINUTES_GRANT}m.`
        : buildLockoutExplanation(activeChoice, prog);
    }
    if (claimBtn) {
      claimBtn.disabled = !prog.ready || rewardsClaimedToday >= maxDailyRewards;
    }
  }

  function buildLockoutExplanation(req, prog) {
    const parts = [];
    if (prog.remaining > 0) {
      parts.push(`${formatSeconds(prog.remaining)} minimum lockout remaining`);
    }
    if (req.minInteractions > 0 && !prog.interactionsOk) {
      parts.push(`${interactions}/${req.minInteractions} memory interactions`);
    }
    return `Rushing/skipping blocked: ${parts.join(" · ")}.`;
  }

  function render() {
    if (!isOpen) {
      container.innerHTML = "";
      return;
    }

    const capReached = rewardsClaimedToday >= maxDailyRewards;
    const prog = getProgress();

    container.innerHTML = `
      <div class="sg-lock-overlay" id="sg-lock-overlay" role="dialog" aria-modal="true" aria-labelledby="sg-lock-title">
        <div class="sg-lock-panel">
          <div class="sg-lock-banner">
            <div>
              <h2 id="sg-lock-title" class="sg-title" style="color:#fecaca;">Time's Up — Screen Locked</h2>
              <p class="sg-subtitle" style="color:#fca5a5;">
                Complete a verified healthy recovery activity to unlock +${REWARD_MINUTES_GRANT} minutes (${rewardsClaimedToday}/${maxDailyRewards} daily rewards used).
              </p>
            </div>
            <div class="sg-lock-clock">00:00:00</div>
          </div>

          ${
            capReached
              ? `<div class="sg-error">Daily reward cap reached (${maxDailyRewards}/${maxDailyRewards}). Rest up and return tomorrow!</div>`
              : ""
          }

          ${statusNotice ? `<div class="sg-error" style="margin-top:10px;">${statusNotice}</div>` : ""}

          <div class="sg-choices-grid" role="list" aria-label="Recovery choices">
            ${Object.values(ACTIVITY_REQUIREMENTS)
              .map(
                (item) => `
                <button
                  type="button"
                  class="sg-choice-card"
                  data-choice="${item.choice}"
                  ${capReached ? "disabled" : ""}
                >
                  <div class="sg-choice-title">${item.label}</div>
                  <div class="sg-choice-meta">Min ${formatSeconds(item.minDurationSeconds)}${
                    item.minInteractions ? ` · ${item.minInteractions}+ moves` : ""
                  }</div>
                  <div class="sg-choice-desc">${item.description}</div>
                </button>
              `
              )
              .join("")}
          </div>

          ${
            activeChoice
              ? `
            <div class="sg-session-box">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                <div>
                  <div style="font-weight:700;font-size:1.05rem;">Active: ${activeChoice.label}</div>
                  <div class="sg-hint">Lockout countdown: <strong id="sg-lockout-remaining">${formatSeconds(prog.remaining)}</strong></div>
                </div>
                <button type="button" class="sg-btn" id="sg-cancel-choice">Switch Activity</button>
              </div>

              <div class="sg-progress-track" aria-label="Activity lockout progress">
                <div class="sg-progress-fill" id="sg-lockout-fill" style="width:${prog.pct}%;"></div>
              </div>

              <div class="sg-anticheat-note ${prog.ready ? "is-ready" : ""}" id="sg-anticheat-note">
                ${
                  prog.ready
                    ? `Minimum time & activity checks complete! Claim +${REWARD_MINUTES_GRANT}m.`
                    : buildLockoutExplanation(activeChoice, prog)
                }
              </div>

              ${activeChoice.choice === "media_message" ? renderMediaPlayerMarkup() : ""}
              ${activeChoice.choice === "brain_game" ? renderMemoryGameMarkup() : ""}

              <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button
                  type="button"
                  class="sg-btn sg-btn-emerald"
                  id="sg-claim-reward-btn"
                  ${!prog.ready || capReached ? "disabled" : ""}
                >
                  Claim +${REWARD_MINUTES_GRANT}m Reward
                </button>
              </div>
            </div>
          `
              : ""
          }
        </div>
      </div>
    `;

    container.querySelectorAll("[data-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        startChoice(btn.getAttribute("data-choice"));
      });
    });

    const cancelBtn = container.querySelector("#sg-cancel-choice");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => {
        activeChoice = null;
        render();
      });
    }

    const fileInput = container.querySelector("#sg-media-upload");
    if (fileInput) {
      fileInput.addEventListener("change", (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (uploadedMediaUrl) URL.revokeObjectURL(uploadedMediaUrl);
        uploadedMediaUrl = URL.createObjectURL(file);
        uploadedMediaType = file.type.startsWith("video/") ? "video" : "audio";
        render();
      });
    }

    container.querySelectorAll("[data-memory-index]").forEach((tile) => {
      tile.addEventListener("click", () => {
        const idx = Number(tile.getAttribute("data-memory-index"));
        if (flipped.includes(idx) || matched.has(idx) || flipped.length >= 2) return;
        interactions += 1;
        flipped.push(idx);
        if (flipped.length === 2) {
          const [a, b] = flipped;
          if (cards[a] === cards[b]) {
            matched.add(a);
            matched.add(b);
            flipped = [];
          } else {
            setTimeout(() => {
              flipped = [];
              render();
            }, 550);
          }
        }
        render();
      });
    });

    const claimBtn = container.querySelector("#sg-claim-reward-btn");
    if (claimBtn) {
      claimBtn.addEventListener("click", () => {
        const latest = getProgress();
        if (!latest.ready) {
          statusNotice = buildLockoutExplanation(activeChoice, latest);
          render();
          return;
        }
        activeChoice = null;
        isOpen = false;
        if (tickTimer) clearInterval(tickTimer);
        onRewardGranted?.(REWARD_MINUTES_GRANT);
      });
    }
  }

  function renderMediaPlayerMarkup() {
    return `
      <div style="display:grid;gap:10px;">
        <label class="sg-hint" for="sg-media-upload">
          Upload a parent, relative, or friend video/audio message:
        </label>
        <input id="sg-media-upload" class="sg-input" type="file" accept="video/*,audio/*" />
        ${
          uploadedMediaUrl
            ? uploadedMediaType === "video"
              ? `<video class="sg-media-player" controls src="${uploadedMediaUrl}"></video>`
              : `<audio controls style="width:100%;" src="${uploadedMediaUrl}"></audio>`
            : `<div class="sg-hint">No file selected yet. Select an MP4/WebM/MP3/WAV clip to play while the 1-minute lockout completes.</div>`
        }
      </div>
    `;
  }

  function renderMemoryGameMarkup() {
    return `
      <div style="display:grid;gap:10px;">
        <div class="sg-hint">
          Working Memory Check: <strong>${interactions}</strong> / ${activeChoice.minInteractions} interactions completed · ${matched.size / 2}/${MEMORY_SYMBOLS.length / 2} pairs matched
        </div>
        <div class="sg-memory-grid">
          ${cards
            .map((sym, idx) => {
              const isFlipped = flipped.includes(idx) || matched.has(idx);
              const isMatched = matched.has(idx);
              return `
                <button
                  type="button"
                  class="sg-memory-tile ${isFlipped ? "is-flipped" : ""} ${isMatched ? "is-matched" : ""}"
                  data-memory-index="${idx}"
                  aria-label="Memory card ${idx + 1}"
                >
                  ${isFlipped ? sym : "?"}
                </button>
              `;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  return {
    open(state) {
      isOpen = true;
      rewardsClaimedToday = state.rewardsClaimedToday;
      maxDailyRewards = state.maxDailyRewards;
      render();
    },
    close() {
      isOpen = false;
      activeChoice = null;
      if (tickTimer) clearInterval(tickTimer);
      render();
    },
    sync(state) {
      rewardsClaimedToday = state.rewardsClaimedToday;
      maxDailyRewards = state.maxDailyRewards;
      if (state.status === "locked" && !isOpen) {
        isOpen = true;
        render();
      } else if (state.status !== "locked" && isOpen) {
        isOpen = false;
        activeChoice = null;
        render();
      }
    },
  };
}
