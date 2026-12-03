import { recommendScreentime } from "../domainPreview.js";

/**
 * Sleep & Age Onboarding Modal (MM/YYYY birth date, optional sex, sleep questions).
 */
export function renderOnboardingModal(container, { initialInput, onSubmit, onClose, dismissible }) {
  const draft = { ...initialInput };
  let errorMsg = "";

  function draw() {
    container.innerHTML = `
      <div class="sg-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sg-onboard-title">
        <div class="sg-modal">
          <div class="sg-card-header">
            <div>
              <h2 id="sg-onboard-title" class="sg-title">Sleep &amp; Age Check-In</h2>
              <p class="sg-subtitle">Personalized daily screentime guidance from your age and sleep habits.</p>
            </div>
            ${
              dismissible
                ? `<button type="button" class="sg-btn" id="sg-onboard-close" aria-label="Close modal">Close</button>`
                : ""
            }
          </div>

          <form id="sg-onboard-form" class="sg-form-grid" novalidate>
            <div class="sg-field">
              <label class="sg-label-row" for="sg-birth-date">
                <span>Birth Date (MM/YYYY)</span>
                <span class="sg-hint">Required</span>
              </label>
              <input
                id="sg-birth-date"
                class="sg-input"
                type="text"
                inputmode="numeric"
                placeholder="MM/YYYY (e.g. 04/2011)"
                value="${escapeAttr(draft.birthDate)}"
                required
              />
              <span class="sg-hint">Used only to classify kid / teen / adult sleep &amp; screen baselines.</span>
            </div>

            <div class="sg-field">
              <label class="sg-label-row" for="sg-sex">
                <span>Sex (Optional)</span>
                <span class="sg-hint">Optional</span>
              </label>
              <select id="sg-sex" class="sg-select">
                <option value="unspecified" ${draft.sex === "unspecified" ? "selected" : ""}>Prefer not to say</option>
                <option value="female" ${draft.sex === "female" ? "selected" : ""}>Female</option>
                <option value="male" ${draft.sex === "male" ? "selected" : ""}>Male</option>
                <option value="other" ${draft.sex === "other" ? "selected" : ""}>Other</option>
              </select>
            </div>

            <div class="sg-field">
              <label class="sg-label-row" for="sg-sleep-hours">
                <span>Average Nightly Sleep</span>
                <span class="sg-label-value" id="sg-sleep-hours-val">${draft.avgSleepHours} hrs</span>
              </label>
              <input
                id="sg-sleep-hours"
                class="sg-range"
                type="range"
                min="3"
                max="14"
                step="0.5"
                value="${draft.avgSleepHours}"
              />
            </div>

            <div class="sg-field">
              <label class="sg-label-row" for="sg-consistency">
                <span>Sleep Schedule Consistency</span>
                <span class="sg-label-value" id="sg-consistency-val">${draft.sleepConsistencyScore}/100</span>
              </label>
              <input
                id="sg-consistency"
                class="sg-range"
                type="range"
                min="0"
                max="100"
                step="5"
                value="${draft.sleepConsistencyScore}"
              />
              <span class="sg-hint">0 = erratic bedtimes, 100 = very regular schedule</span>
            </div>

            <div class="sg-field">
              <label class="sg-label-row" for="sg-fatigue">
                <span>Daytime Fatigue Level</span>
                <span class="sg-label-value" id="sg-fatigue-val">${draft.daytimeFatigueLevel}/10</span>
              </label>
              <input
                id="sg-fatigue"
                class="sg-range"
                type="range"
                min="0"
                max="10"
                step="1"
                value="${draft.daytimeFatigueLevel}"
              />
              <span class="sg-hint">0 = alert all day, 10 = exhausted</span>
            </div>

            ${errorMsg ? `<div class="sg-error" role="alert">${escapeHtml(errorMsg)}</div>` : ""}

            <button type="submit" class="sg-btn sg-btn-primary">
              Calculate My Screentime Plan
            </button>
          </form>
        </div>
      </div>
    `;

    const birthInput = container.querySelector("#sg-birth-date");
    const sexSelect = container.querySelector("#sg-sex");
    const sleepRange = container.querySelector("#sg-sleep-hours");
    const consRange = container.querySelector("#sg-consistency");
    const fatRange = container.querySelector("#sg-fatigue");

    birthInput.addEventListener("input", (e) => {
      draft.birthDate = e.target.value;
    });
    sexSelect.addEventListener("change", (e) => {
      draft.sex = e.target.value;
    });
    sleepRange.addEventListener("input", (e) => {
      draft.avgSleepHours = Number(e.target.value);
      container.querySelector("#sg-sleep-hours-val").textContent = `${draft.avgSleepHours} hrs`;
    });
    consRange.addEventListener("input", (e) => {
      draft.sleepConsistencyScore = Number(e.target.value);
      container.querySelector("#sg-consistency-val").textContent = `${draft.sleepConsistencyScore}/100`;
    });
    fatRange.addEventListener("input", (e) => {
      draft.daytimeFatigueLevel = Number(e.target.value);
      container.querySelector("#sg-fatigue-val").textContent = `${draft.daytimeFatigueLevel}/10`;
    });

    const closeBtn = container.querySelector("#sg-onboard-close");
    if (closeBtn) {
      closeBtn.addEventListener("click", () => onClose?.());
    }

    container.querySelector("#sg-onboard-form").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const recommendation = recommendScreentime(draft);
        errorMsg = "";
        onSubmit({ input: { ...draft }, recommendation });
      } catch (err) {
        errorMsg = err?.message || "Please check your inputs.";
        draw();
      }
    });
  }

  draw();
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(str) {
  return escapeHtml(str).replaceAll('"', "&quot;");
}
