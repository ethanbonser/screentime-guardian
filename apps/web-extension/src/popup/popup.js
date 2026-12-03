import { formatMinutes, recommendScreentime } from "@screentime-guardian/shared-core";

const STORAGE_KEY = "sg_popup_onboarding";

function sendMessage(msg) {
  return new Promise((resolve) => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(msg, (reply) => resolve(reply));
    } else {
      resolve(null);
    }
  });
}

function loadSavedOnboarding() {
  return new Promise((resolve) => {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      chrome.storage.local.get(STORAGE_KEY, (res) => resolve(res?.[STORAGE_KEY] || null));
    } else {
      resolve(null);
    }
  });
}

function saveOnboarding(data) {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: data });
  }
}

let currentAllowanceMin = null;
let currentRec = null;
let allowanceConfigured = false;
let pendingMaxDailyRewards = null;

function renderAnalysis() {
  const summaryEl = document.getElementById("sg-analysis-summary");
  const presetsEl = document.getElementById("sg-presets");

  if (!currentRec) {
    summaryEl.textContent =
      "Complete the sleep & age check-in to get personalized daily limit presets.";
    presetsEl.innerHTML = "";
    document.getElementById("sg-onboard-form").hidden = false;
    return;
  }

  const ruleCopy = allowanceConfigured
    ? "Selecting a preset sets tomorrow's limit (does not refill today)."
    : "First setup applies immediately:";

  summaryEl.textContent = `${currentRec.explanation} ${ruleCopy}`;
  presetsEl.innerHTML = currentRec.presetsMinutes
    .map(
      (mins) => `
      <button type="button" class="sg-preset-btn ${mins === currentAllowanceMin ? "is-active" : ""}" data-mins="${mins}">
        ${formatMinutes(mins)}
      </button>
    `
    )
    .join("");

  presetsEl.querySelectorAll("[data-mins]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mins = Number(btn.getAttribute("data-mins"));
      currentAllowanceMin = mins;
      const reply = await sendMessage({ type: "setAllowance", minutes: mins });
      if (reply?.ok) applyStateReply(reply);
      renderAnalysis();
    });
  });
}

function applyStateReply(reply) {
  if (!reply || !reply.ok) return;
  const { state, display } = reply;
  currentAllowanceMin = Math.round(state.dailyAllowanceSeconds / 60);
  if (typeof reply.allowanceConfigured === "boolean") {
    allowanceConfigured = reply.allowanceConfigured;
  }
  pendingMaxDailyRewards =
    typeof reply.pendingMaxDailyRewards === "number" ? reply.pendingMaxDailyRewards : null;

  document.getElementById("sg-timer-display").textContent = display;
  document.getElementById("sg-timer-card").setAttribute("data-status", state.status);
  const pill = document.getElementById("sg-status-pill");
  pill.textContent = state.status;
  document.getElementById("sg-status-text").textContent =
    state.status === "locked" ? "Locked — complete a recovery activity" : "Active daily countdown";
  document.getElementById("sg-timer-meta").textContent =
    `Limit: ${formatMinutes(currentAllowanceMin)} · Rewards: ${state.rewardsClaimedToday} / ${state.maxDailyRewards} (+${state.rewardMinutesGrant}m each)`;

  const capSelect = document.getElementById("sg-reward-cap");
  if (capSelect) capSelect.value = String(state.maxDailyRewards);

  const capNote = document.getElementById("sg-cap-note");
  if (capNote) {
    capNote.textContent =
      pendingMaxDailyRewards != null
        ? `Cap rises to ${pendingMaxDailyRewards} tomorrow`
        : "Lowering applies now; raising applies tomorrow";
  }
}

async function refresh() {
  const reply = await sendMessage({ type: "getState" });
  if (reply?.ok) {
    const prevConfigured = allowanceConfigured;
    applyStateReply(reply);
    if (prevConfigured !== allowanceConfigured) {
      renderAnalysis();
    }
  }
}

document.getElementById("sg-toggle-onboard").addEventListener("click", () => {
  const form = document.getElementById("sg-onboard-form");
  form.hidden = !form.hidden;
});

document.getElementById("sg-sleep").addEventListener("input", (e) => {
  document.getElementById("sg-sleep-val").textContent = e.target.value;
});
document.getElementById("sg-cons").addEventListener("input", (e) => {
  document.getElementById("sg-cons-val").textContent = e.target.value;
});
document.getElementById("sg-fat").addEventListener("input", (e) => {
  document.getElementById("sg-fat-val").textContent = e.target.value;
});

document.getElementById("sg-reward-cap").addEventListener("change", async (e) => {
  const cap = Number(e.target.value);
  const reply = await sendMessage({ type: "setMaxRewards", cap });
  if (reply?.ok) applyStateReply(reply);
});

document.getElementById("sg-onboard-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const errEl = document.getElementById("sg-onboard-err");
  try {
    const input = {
      birthDate: document.getElementById("sg-birth-date").value,
      sex: document.getElementById("sg-sex").value,
      avgSleepHours: Number(document.getElementById("sg-sleep").value),
      sleepConsistencyScore: Number(document.getElementById("sg-cons").value),
      daytimeFatigueLevel: Number(document.getElementById("sg-fat").value),
    };
    currentRec = recommendScreentime(input);
    saveOnboarding(input);
    errEl.hidden = true;
    document.getElementById("sg-onboard-form").hidden = true;
    renderAnalysis();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

(async () => {
  const saved = await loadSavedOnboarding();
  if (saved) {
    document.getElementById("sg-birth-date").value = saved.birthDate || "";
    document.getElementById("sg-sex").value = saved.sex || "unspecified";
    document.getElementById("sg-sleep").value = String(saved.avgSleepHours ?? 8);
    document.getElementById("sg-sleep-val").textContent = String(saved.avgSleepHours ?? 8);
    document.getElementById("sg-cons").value = String(saved.sleepConsistencyScore ?? 80);
    document.getElementById("sg-cons-val").textContent = String(saved.sleepConsistencyScore ?? 80);
    document.getElementById("sg-fat").value = String(saved.daytimeFatigueLevel ?? 3);
    document.getElementById("sg-fat-val").textContent = String(saved.daytimeFatigueLevel ?? 3);
    try {
      currentRec = recommendScreentime({
        birthDate: saved.birthDate,
        sex: saved.sex || "unspecified",
        avgSleepHours: Number(saved.avgSleepHours ?? 8),
        sleepConsistencyScore: Number(saved.sleepConsistencyScore ?? 80),
        daytimeFatigueLevel: Number(saved.daytimeFatigueLevel ?? 3),
      });
    } catch {
      currentRec = null;
    }
  }
  await refresh();
  renderAnalysis();
  setInterval(refresh, 1000);
})();
