import {
  MIN_ALLOWED_MINUTES,
  type AgeGroup,
  type RecommendationFactor,
  type ScreentimeRecommendation,
  type SleepAssessmentInput,
} from "./types";

export type RecommendationErrorCode =
  | "invalid_birth_date"
  | "birth_date_in_future"
  | "birth_date_implausible"
  | "invalid_sleep_hours"
  | "invalid_consistency_score"
  | "invalid_fatigue_level";

export class RecommendationInputError extends Error {
  constructor(
    public readonly code: RecommendationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RecommendationInputError";
  }
}

export interface ParsedBirthDate {
  month: number; // 1-12
  year: number;
}

/** Parse "MM/YYYY" (a 1-digit month is tolerated). Throws RecommendationInputError. */
export function parseBirthDate(value: string): ParsedBirthDate {
  const m = /^\s*(\d{1,2})\/(\d{4})\s*$/.exec(value ?? "");
  if (!m) {
    throw new RecommendationInputError("invalid_birth_date", `Birth date must look like MM/YYYY, got "${value}".`);
  }
  const month = Number(m[1]);
  const year = Number(m[2]);
  if (month < 1 || month > 12) {
    throw new RecommendationInputError("invalid_birth_date", `Month must be 01-12, got ${m[1]}.`);
  }
  return { month, year };
}

/** Whole years of age; the birthday is taken as the 1st of the birth month. */
export function ageInYears(birth: ParsedBirthDate, now: Date): number {
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;
  if (birth.year > nowYear || (birth.year === nowYear && birth.month > nowMonth)) {
    throw new RecommendationInputError("birth_date_in_future", "Birth date is in the future.");
  }
  const age = nowYear - birth.year - (nowMonth < birth.month ? 1 : 0);
  if (age > 120) {
    throw new RecommendationInputError("birth_date_implausible", "Birth date implies an age over 120.");
  }
  return age;
}

/** Kid: 0-12, Teen: 13-17, Adult: 18+. */
export function classifyAge(ageYears: number): AgeGroup {
  if (ageYears < 13) return "kid";
  if (ageYears < 18) return "teen";
  return "adult";
}

/** Baseline daily recreational screen minutes before sleep adjustments. */
export function baselineMinutesFor(ageYears: number): number {
  if (ageYears < 2) return MIN_ALLOWED_MINUTES; // guidance: avoid screens under 2
  if (ageYears <= 5) return 60;
  if (ageYears <= 8) return 90;
  if (ageYears <= 12) return 120;
  if (ageYears <= 15) return 150;
  if (ageYears <= 17) return 180;
  return 240;
}

/** General-population sleep ranges (hours), per common pediatric/adult guidance. */
export function recommendedSleepRange(ageYears: number): { min: number; max: number } {
  if (ageYears < 3) return { min: 11, max: 14 };
  if (ageYears <= 5) return { min: 10, max: 13 };
  if (ageYears <= 12) return { min: 9, max: 12 };
  if (ageYears <= 17) return { min: 8, max: 10 };
  return { min: 7, max: 9 };
}

/**
 * Small, transparent nudge: population studies report females averaging
 * slightly more sleep need from adolescence on. Applied to the target only.
 */
const FEMALE_SLEEP_TARGET_OFFSET_H = 0.25;

const PRESET_STEPS = [10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360];

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function validate(input: SleepAssessmentInput): void {
  const fin = Number.isFinite;
  if (!fin(input.avgSleepHours) || input.avgSleepHours < 0 || input.avgSleepHours > 24) {
    throw new RecommendationInputError("invalid_sleep_hours", "avgSleepHours must be 0-24.");
  }
  if (!fin(input.sleepConsistencyScore) || input.sleepConsistencyScore < 0 || input.sleepConsistencyScore > 100) {
    throw new RecommendationInputError("invalid_consistency_score", "sleepConsistencyScore must be 0-100.");
  }
  if (!fin(input.daytimeFatigueLevel) || input.daytimeFatigueLevel < 0 || input.daytimeFatigueLevel > 10) {
    throw new RecommendationInputError("invalid_fatigue_level", "daytimeFatigueLevel must be 0-10.");
  }
}

function consistencyMultiplier(score: number): number {
  if (score >= 90) return 1.03;
  if (score >= 75) return 1;
  if (score >= 60) return 0.96;
  if (score >= 40) return 0.92;
  return 0.88;
}

function fatigueMultiplier(level: number): number {
  if (level <= 2) return 1;
  if (level <= 4) return 0.97;
  if (level <= 6) return 0.93;
  if (level <= 8) return 0.88;
  return 0.84;
}

export function buildPresets(recommendedMinutes: number): number[] {
  const set = new Set<number>([MIN_ALLOWED_MINUTES, recommendedMinutes]);
  for (const step of PRESET_STEPS) {
    if (step >= MIN_ALLOWED_MINUTES && step <= recommendedMinutes) set.add(step);
  }
  return [...set].sort((a, b) => a - b);
}

export function recommendScreentime(
  input: SleepAssessmentInput,
  now: Date = new Date(),
): ScreentimeRecommendation {
  validate(input);
  const birth = parseBirthDate(input.birthDate);
  const ageYears = ageInYears(birth, now);
  const ageGroup = classifyAge(ageYears);
  const baseline = baselineMinutesFor(ageYears);

  const range = recommendedSleepRange(ageYears);
  const femaleOffset = input.sex === "female" && ageYears >= 13 ? FEMALE_SLEEP_TARGET_OFFSET_H : 0;
  const targetMin = range.min + femaleOffset;
  const deficit = Math.max(0, targetMin - input.avgSleepHours);

  const sleepMult = 1 - Math.min(0.4, deficit * 0.12);
  const consMult = consistencyMultiplier(input.sleepConsistencyScore);
  const fatMult = fatigueMultiplier(input.daytimeFatigueLevel);
  const combined = Math.min(1.05, Math.max(0.45, sleepMult * consMult * fatMult));

  const rounded = Math.round((baseline * combined) / 5) * 5;
  const recommendedMinutes = Math.max(MIN_ALLOWED_MINUTES, rounded);

  const factors: RecommendationFactor[] = [
    {
      id: "age_baseline",
      label: "Age",
      multiplier: 1,
      detail: `${ageYears}-year-old ${ageGroup}: starting point of ${formatMinutes(baseline)} a day.`,
    },
    {
      id: "sleep_duration",
      label: "Sleep duration",
      multiplier: Math.round(sleepMult * 100) / 100,
      detail:
        deficit > 0
          ? `Averaging ${input.avgSleepHours}h vs ${round1(targetMin)}h+ needed (${round1(deficit)}h short).`
          : `Averaging ${input.avgSleepHours}h meets the ${round1(targetMin)}h+ target.`,
    },
    {
      id: "sleep_consistency",
      label: "Sleep consistency",
      multiplier: consMult,
      detail: `Consistency score ${input.sleepConsistencyScore}/100.`,
    },
    {
      id: "daytime_fatigue",
      label: "Daytime fatigue",
      multiplier: fatMult,
      detail: `Fatigue level ${input.daytimeFatigueLevel}/10.`,
    },
  ];

  const highlights: string[] = [
    `${ageGroup === "adult" ? "Adult" : ageGroup === "teen" ? "Teen" : "Kid"} (${ageYears} years)`,
    deficit > 0
      ? `Sleep is ${round1(deficit)}h below target`
      : `Sleep meets the ${range.min}-${range.max}h range`,
    `Recommended: ${formatMinutes(recommendedMinutes)} per day`,
  ];

  const parts: string[] = [
    `For a ${ageYears}-year-old ${ageGroup}, we start from ${formatMinutes(baseline)} of recreational screen time a day.`,
  ];
  if (deficit > 0) {
    parts.push(
      `You average ${input.avgSleepHours} hours of sleep against a target of ${round1(targetMin)}–${range.max}, so we lowered the limit to protect rest.`,
    );
  } else {
    parts.push(`Your ${input.avgSleepHours} hours of sleep is in a healthy range, so sleep did not reduce your limit.`);
  }
  if (consMult < 1) parts.push("An irregular sleep schedule trims it slightly further.");
  if (fatMult < 1) parts.push("Daytime tiredness also trims it, since screens late in the day can worsen sleep.");
  if (consMult > 1) parts.push("A very regular sleep schedule earns a small bonus.");
  parts.push(`Your recommended daily limit is ${formatMinutes(recommendedMinutes)}. You can pick anything from ${MIN_ALLOWED_MINUTES} minutes up to that.`);
  parts.push("This is a general wellness guideline, not medical advice.");

  return {
    ageYears,
    ageGroup,
    baselineMinutes: baseline,
    recommendedMinutes,
    recommendedHours: Math.round((recommendedMinutes / 60) * 100) / 100,
    minAllowedMinutes: MIN_ALLOWED_MINUTES,
    presetsMinutes: buildPresets(recommendedMinutes),
    recommendedSleepHours: range,
    sleepDeficitHours: round1(deficit),
    factors,
    explanation: parts.join(" "),
    highlights,
  };
}
