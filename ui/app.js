import {
  DEFAULT_MAX_DAILY_REWARDS,
  MIN_ALLOWED_MINUTES,
  recommendScreentime,
} from "./domainPreview.js";
import { renderOnboardingModal } from "./components/OnboardingModal.js";
import { renderAnalysisScreen } from "./components/AnalysisScreen.js";
import { createCornerTimerWidget } from "./components/CornerTimerWidget.js";
import { createLockScreenHub } from "./components/LockScreenHub.js";

const initialInput = {
  birthDate: "05/2011",
  sex: "unspecified",
  avgSleepHours: 8,
  sleepConsistencyScore: 80,
  daytimeFatigueLevel: 3,
};

let sleepInput = { ...initialInput };
let recommendation = recommendScreentime(sleepInput);
let showOnboarding = true;
let hasInitializedAllowance = false;

const timerState = {
  status: "allowed",
  remainingSeconds: recommendation.recommendedMinutes * 60,
  dailyAllowanceMinutes: recommendation.recommendedMinutes,
  tomorrowAllowanceMinutes: null,
  warningThresholdSeconds: 300,
  rewardsClaimedToday: 0,
  maxDailyRewards: DEFAULT_MAX_DAILY_REWARDS,
  tomorrowMaxDailyRewards: null,
};

const onboardingMount = document.getElementById("sg-onboarding-mount");
const analysisMount = document.getElementById("sg-analysis-mount");
const widgetMount = document.getElementById("sg-widget-mount");
const lockMount = document.getElementById("sg-lock-mount");

const widget = createCornerTimerWidget(widgetMount, {
  onCornerChange: () => {},
  onScaleChange: () => {},
  onOpenLock: () => lockHub.open(timerState),
});

const lockHub = createLockScreenHub(lockMount, {
  onRewardGranted: (minutes) => {
    timerState.rewardsClaimedToday += 1;
    timerState.remainingSeconds = minutes * 60;
    timerState.status = timerState.remainingSeconds <= timerState.warningThresholdSeconds ? "warning" : "allowed";
    syncAll();
  },
});

function syncPreviewPills() {
  document.querySelectorAll("[data-sim-status]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.getAttribute("data-sim-status") === timerState.status);
  });
}

function renderOnboarding() {
  if (!showOnboarding) {
    onboardingMount.innerHTML = "";
    return;
  }
  renderOnboardingModal(onboardingMount, {
    initialInput: sleepInput,
    dismissible: true,
    onClose: () => {
      showOnboarding = false;
      renderOnboarding();
    },
    onSubmit: ({ input, recommendation: rec }) => {
      sleepInput = input;
      recommendation = rec;
      const clamped = Math.max(MIN_ALLOWED_MINUTES, rec.recommendedMinutes);
      if (!hasInitializedAllowance) {
        timerState.dailyAllowanceMinutes = clamped;
        timerState.remainingSeconds = clamped * 60;
        timerState.status = "allowed";
        hasInitializedAllowance = true;
      } else {
        timerState.tomorrowAllowanceMinutes = clamped;
      }
      showOnboarding = false;
      syncAll();
    },
  });
}

function renderAnalysis() {
  renderAnalysisScreen(analysisMount, {
    recommendation,
    selectedAllowanceMinutes: timerState.dailyAllowanceMinutes,
    tomorrowAllowanceMinutes: timerState.tomorrowAllowanceMinutes,
    hasInitializedAllowance,
    maxDailyRewards: timerState.maxDailyRewards,
    rewardsClaimedToday: timerState.rewardsClaimedToday,
    onSelectPreset: (mins) => {
      const clamped = Math.max(MIN_ALLOWED_MINUTES, mins);
      if (!hasInitializedAllowance) {
        timerState.dailyAllowanceMinutes = clamped;
        timerState.remainingSeconds = clamped * 60;
        timerState.status = timerState.remainingSeconds <= timerState.warningThresholdSeconds ? "warning" : "allowed";
        hasInitializedAllowance = true;
      } else {
        // Subsequent changes apply tomorrow and never refill today's remaining time
        timerState.tomorrowAllowanceMinutes = clamped;
      }
      syncAll();
    },
    onChangeRewardCap: (cap) => {
      if (cap <= timerState.maxDailyRewards) {
        timerState.maxDailyRewards = cap;
      } else {
        timerState.tomorrowMaxDailyRewards = cap;
      }
      syncAll();
    },
    onReopenOnboarding: () => {
      showOnboarding = true;
      renderOnboarding();
    },
  });
}

function syncAll() {
  renderOnboarding();
  renderAnalysis();
  widget.update({
    status: timerState.status,
    remainingSeconds: timerState.remainingSeconds,
  });
  lockHub.sync(timerState);
  syncPreviewPills();
}

// Preview toolbar handlers
document.getElementById("sg-open-onboarding-btn").addEventListener("click", () => {
  showOnboarding = true;
  renderOnboarding();
});

document.querySelectorAll("[data-sim-status]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const nextStatus = btn.getAttribute("data-sim-status");
    timerState.status = nextStatus;
    if (nextStatus === "allowed") {
      timerState.remainingSeconds = Math.max(600, timerState.dailyAllowanceMinutes * 60);
    } else if (nextStatus === "warning") {
      timerState.remainingSeconds = 240; // 00:04:00
    } else if (nextStatus === "locked") {
      timerState.remainingSeconds = 0;
    }
    syncAll();
  });
});

// Live 1-second countdown
setInterval(() => {
  if (timerState.status === "locked") return;
  if (timerState.remainingSeconds > 0) {
    timerState.remainingSeconds -= 1;
    if (timerState.remainingSeconds === 0) {
      timerState.status = "locked";
      syncAll();
      return;
    }
    if (
      timerState.remainingSeconds <= timerState.warningThresholdSeconds &&
      timerState.status !== "warning"
    ) {
      timerState.status = "warning";
      syncAll();
      return;
    }
    widget.update({
      status: timerState.status,
      remainingSeconds: timerState.remainingSeconds,
    });
  }
}, 1000);

syncAll();
