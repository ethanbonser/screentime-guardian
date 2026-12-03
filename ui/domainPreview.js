/**
 * Client-side domain preview helper mirroring packages/shared-core rules
 * for the standalone ui/ preview server (without importing Node-only modules).
 */

export const MIN_ALLOWED_MINUTES = 10;
export const REWARD_MINUTES_GRANT = 30;
export const DEFAULT_MAX_DAILY_REWARDS = 3;

export const ACTIVITY_REQUIREMENTS = {
  chore: {
    choice: "chore",
    label: "Common Chore",
    description: "Tidy your workspace, wash dishes, or fold laundry.",
    minDurationSeconds: 300,
    minInteractions: 0,
  },
  activity: {
    choice: "activity",
    label: "Common Activity",
    description: "Take a brisk walk, stretch, hydrate, or read a book.",
    minDurationSeconds: 300,
    minInteractions: 0,
  },
  break: {
    choice: "break",
    label: "Recommended Break",
    description: "Step away from screens and rest your eyes and posture.",
    minDurationSeconds: 180,
    minInteractions: 0,
  },
  media_message: {
    choice: "media_message",
    label: "Family / Friend Message",
    description: "Watch or listen to an uploaded parent, relative, or friend clip.",
    minDurationSeconds: 60,
    minInteractions: 0,
  },
  brain_game: {
    choice: "brain_game",
    label: "Working Memory Game",
    description: "Complete at least 5 card-flip interactions and 90s of focus.",
    minDurationSeconds: 90,
    minInteractions: 5,
  },
};

const PRESET_STEPS = [10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360];

export function formatSeconds(totalSeconds) {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return [h, m, s].map((v) => String(v).padStart(2, "0")).join(":");
}

export function formatMinutes(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function parseBirthDate(value) {
  const match = /^\s*(\d{1,2})\/(\d{4})\s*$/.exec(value || "");
  if (!match) {
    throw new Error('Birth date must be in MM/YYYY format (e.g. "05/2012").');
  }
  const month = Number(match[1]);
  const year = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error("Birth month must be between 01 and 12.");
  }
  return { month, year };
}

export function recommendScreentime(input, now = new Date()) {
  const birth = parseBirthDate(input.birthDate);
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;
  if (birth.year > nowYear || (birth.year === nowYear && birth.month > nowMonth)) {
    throw new Error("Birth date cannot be in the future.");
  }
  const ageYears = nowYear - birth.year - (nowMonth < birth.month ? 1 : 0);
  if (ageYears > 120) {
    throw new Error("Birth date implies an age over 120.");
  }

  const ageGroup = ageYears < 13 ? "kid" : ageYears < 18 ? "teen" : "adult";
  const baseline =
    ageYears < 2
      ? MIN_ALLOWED_MINUTES
      : ageYears <= 5
        ? 60
        : ageYears <= 8
          ? 90
          : ageYears <= 12
            ? 120
            : ageYears <= 15
              ? 150
              : ageYears <= 17
                ? 180
                : 240;

  const sleepRange =
    ageYears < 3
      ? { min: 11, max: 14 }
      : ageYears <= 5
        ? { min: 10, max: 13 }
        : ageYears <= 12
          ? { min: 9, max: 12 }
          : ageYears <= 17
            ? { min: 8, max: 10 }
            : { min: 7, max: 9 };

  const femaleOffset = input.sex === "female" && ageYears >= 13 ? 0.25 : 0;
  const targetMin = sleepRange.min + femaleOffset;
  const deficit = Math.max(0, targetMin - input.avgSleepHours);

  const sleepMult = 1 - Math.min(0.4, deficit * 0.12);
  const consMult =
    input.sleepConsistencyScore >= 90
      ? 1.03
      : input.sleepConsistencyScore >= 75
        ? 1
        : input.sleepConsistencyScore >= 60
          ? 0.96
          : input.sleepConsistencyScore >= 40
            ? 0.92
            : 0.88;
  const fatMult =
    input.daytimeFatigueLevel <= 2
      ? 1
      : input.daytimeFatigueLevel <= 4
        ? 0.97
        : input.daytimeFatigueLevel <= 6
          ? 0.93
          : input.daytimeFatigueLevel <= 8
            ? 0.88
            : 0.84;

  const combined = Math.min(1.05, Math.max(0.45, sleepMult * consMult * fatMult));
  const rounded = Math.round((baseline * combined) / 5) * 5;
  const recommendedMinutes = Math.max(MIN_ALLOWED_MINUTES, rounded);

  const presetSet = new Set([MIN_ALLOWED_MINUTES, recommendedMinutes]);
  for (const step of PRESET_STEPS) {
    if (step >= MIN_ALLOWED_MINUTES && step <= recommendedMinutes) {
      presetSet.add(step);
    }
  }
  const presetsMinutes = [...presetSet].sort((a, b) => a - b);

  const round1 = (n) => Math.round(n * 10) / 10;

  return {
    ageYears,
    ageGroup,
    baselineMinutes: baseline,
    recommendedMinutes,
    recommendedHours: Math.round((recommendedMinutes / 60) * 100) / 100,
    minAllowedMinutes: MIN_ALLOWED_MINUTES,
    presetsMinutes,
    recommendedSleepHours: sleepRange,
    sleepDeficitHours: round1(deficit),
    factors: [
      {
        id: "age_baseline",
        label: "Age",
        multiplier: 1,
        detail: `${ageYears}-year-old ${ageGroup}: baseline ${formatMinutes(baseline)}/day.`,
      },
      {
        id: "sleep_duration",
        label: "Sleep duration",
        multiplier: Math.round(sleepMult * 100) / 100,
        detail:
          deficit > 0
            ? `${input.avgSleepHours}h vs ${round1(targetMin)}h+ target (${round1(deficit)}h short).`
            : `${input.avgSleepHours}h meets the ${round1(targetMin)}h+ target.`,
      },
      {
        id: "sleep_consistency",
        label: "Sleep consistency",
        multiplier: consMult,
        detail: `Regularity score ${input.sleepConsistencyScore}/100.`,
      },
      {
        id: "daytime_fatigue",
        label: "Daytime fatigue",
        multiplier: fatMult,
        detail: `Fatigue level ${input.daytimeFatigueLevel}/10.`,
      },
    ],
    explanation: `Recommended daily limit is ${formatMinutes(recommendedMinutes)} (${Math.round((recommendedMinutes / 60) * 100) / 100}h) based on age (${ageGroup}) and sleep recovery signals.`,
    highlights: [
      `Selectable presets range from 10m up to ${formatMinutes(recommendedMinutes)}.`,
      `Recommended nightly sleep for age ${ageYears}: ${sleepRange.min}–${sleepRange.max} hours.`,
      `Each completed recovery activity grants +${REWARD_MINUTES_GRANT}m up to your daily cap.`,
    ],
  };
}
