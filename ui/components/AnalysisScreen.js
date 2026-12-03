import { formatMinutes, REWARD_MINUTES_GRANT } from "../domainPreview.js";

/**
 * Analysis Screen: displays calculated recommendation, 10m..recommended presets,
 * factor breakdown, and daily +30m reward cap settings.
 */
export function renderAnalysisScreen(
  container,
  {
    recommendation,
    selectedAllowanceMinutes,
    tomorrowAllowanceMinutes,
    hasInitializedAllowance,
    maxDailyRewards,
    rewardsClaimedToday,
    onSelectPreset,
    onChangeRewardCap,
    onReopenOnboarding,
  }
) {
  const presets = recommendation.presetsMinutes;
  const activePreset = tomorrowAllowanceMinutes ?? selectedAllowanceMinutes;

  container.innerHTML = `
    <section class="sg-card" aria-labelledby="sg-analysis-title">
      <div class="sg-card-header">
        <div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <h1 id="sg-analysis-title" class="sg-title">Sleep &amp; Screentime Analysis</h1>
            <span class="sg-badge">${recommendation.ageGroup} · ${recommendation.ageYears} yrs</span>
          </div>
          <p class="sg-subtitle">${recommendation.explanation}</p>
        </div>
        <button type="button" class="sg-btn" id="sg-edit-sleep-btn">Edit Sleep &amp; Age</button>
      </div>

      <div class="sg-analysis-hero">
        <div class="sg-stat-box">
          <div class="sg-stat-label">Recommended Daily Limit</div>
          <div class="sg-stat-value">${formatMinutes(recommendation.recommendedMinutes)}</div>
          <div class="sg-hint">${recommendation.recommendedHours} hrs/day (min 10m)</div>
        </div>
        <div class="sg-stat-box">
          <div class="sg-stat-label">Today's Limit</div>
          <div class="sg-stat-value">${formatMinutes(selectedAllowanceMinutes)}</div>
          <div class="sg-hint">${
            tomorrowAllowanceMinutes != null && tomorrowAllowanceMinutes !== selectedAllowanceMinutes
              ? `Tomorrow's limit: ${formatMinutes(tomorrowAllowanceMinutes)}`
              : "Applied to countdown widget"
          }</div>
        </div>
        <div class="sg-stat-box">
          <div class="sg-stat-label">Recommended Sleep</div>
          <div class="sg-stat-value">${recommendation.recommendedSleepHours.min}–${recommendation.recommendedSleepHours.max}h</div>
          <div class="sg-hint">
            ${
              recommendation.sleepDeficitHours > 0
                ? `${recommendation.sleepDeficitHours}h nightly deficit`
                : "On target for your age"
            }
          </div>
        </div>
      </div>

      <div>
        <div class="sg-label-row">
          <span>Choose Daily Screentime Preset (10m up to recommended)</span>
          <span class="sg-hint">${
            hasInitializedAllowance
              ? "Applies tomorrow (does not refill today)"
              : "First setup applies immediately"
          }</span>
        </div>
        <div class="sg-presets-grid" role="group" aria-label="Screentime limit presets">
          ${presets
            .map(
              (mins) => `
              <button
                type="button"
                class="sg-preset-btn ${mins === activePreset ? "is-selected" : ""}"
                data-preset-minutes="${mins}"
              >
                ${formatMinutes(mins)}
              </button>
            `
            )
            .join("")}
        </div>
      </div>

      <div class="sg-reward-cap-row">
        <div>
          <div style="font-weight:700;">Daily +${REWARD_MINUTES_GRANT}m Recovery Reward Cap (0–10)</div>
          <div class="sg-hint">
            ${rewardsClaimedToday}/${maxDailyRewards} claimed today. Lowering applies now; raising applies tomorrow.
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <label for="sg-reward-cap-select" class="sg-hint" style="font-weight:600;">Max Rewards / Day:</label>
          <select id="sg-reward-cap-select" class="sg-select" style="width:auto;min-width:110px;">
            ${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
              .map(
                (cap) => `<option value="${cap}" ${cap === maxDailyRewards ? "selected" : ""}>${cap} (${cap * REWARD_MINUTES_GRANT}m max)</option>`
              )
              .join("")}
          </select>
        </div>
      </div>

      <div class="sg-factors-grid">
        ${recommendation.factors
          .map(
            (f) => `
            <div class="sg-factor-card">
              <div class="sg-factor-top">
                <span>${f.label}</span>
                <span>×${f.multiplier}</span>
              </div>
              <div class="sg-factor-detail">${f.detail}</div>
            </div>
          `
          )
          .join("")}
      </div>
    </section>
  `;

  container.querySelector("#sg-edit-sleep-btn").addEventListener("click", () => {
    onReopenOnboarding?.();
  });

  container.querySelectorAll("[data-preset-minutes]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mins = Number(btn.getAttribute("data-preset-minutes"));
      onSelectPreset?.(mins);
    });
  });

  container.querySelector("#sg-reward-cap-select").addEventListener("change", (e) => {
    onChangeRewardCap?.(Number(e.target.value));
  });
}
