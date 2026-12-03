import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { recommendScreentime, type SleepAssessmentInput } from "../src";

/**
 * Cross-platform parity vectors. The Kotlin port (RecommendationEngine.kt) is
 * tested against the same file. Regenerate deliberately with:
 *   UPDATE_VECTORS=1 node node_modules/vitest/vitest.mjs run recommendationVectors
 * then update the Kotlin port if numbers changed.
 */
const FILE = fileURLToPath(new URL("./fixtures/recommendation-vectors.json", import.meta.url));
const NOW = { year: 2026, month: 6 }; // Kotlin uses LocalDate.of(2026, 6, 15)

const sexes = ["female", "male", "other", "unspecified"] as const;
const births = ["03/2025", "01/2022", "05/2019", "06/2015", "07/2013", "06/2013", "03/2011", "07/2008", "06/2008", "01/1990", "12/1950"];
const sleeps: [number, number, number][] = [
  [9, 90, 0],
  [8, 80, 1],
  [7, 62, 4],
  [6, 45, 6],
  [5, 30, 8],
  [3.5, 10, 10],
  [11, 95, 0],
];

function inputs(): SleepAssessmentInput[] {
  const out: SleepAssessmentInput[] = [];
  births.forEach((birthDate, i) => {
    sleeps.forEach(([avgSleepHours, sleepConsistencyScore, daytimeFatigueLevel], j) => {
      out.push({ birthDate, sex: sexes[(i + j) % 4]!, avgSleepHours, sleepConsistencyScore, daytimeFatigueLevel });
    });
  });
  return out;
}

function summarize(input: SleepAssessmentInput) {
  const r = recommendScreentime(input, new Date(NOW.year, NOW.month - 1, 15));
  return {
    input,
    expect: {
      ageYears: r.ageYears,
      ageGroup: r.ageGroup,
      baselineMinutes: r.baselineMinutes,
      recommendedMinutes: r.recommendedMinutes,
      recommendedHours: r.recommendedHours,
      presetsMinutes: r.presetsMinutes,
      sleepDeficitHours: r.sleepDeficitHours,
      factorMultipliers: r.factors.map((f) => f.multiplier),
    },
  };
}

describe("recommendation parity vectors", () => {
  const generated = inputs().map(summarize);

  if (process.env.UPDATE_VECTORS) {
    it("writes the fixture", () => {
      writeFileSync(FILE, JSON.stringify({ now: "2026-06-15", cases: generated }, null, 1) + "\n");
    });
    return;
  }

  const saved = JSON.parse(readFileSync(FILE, "utf8")) as { now: string; cases: typeof generated };

  it("fixture covers every generated case", () => {
    expect(saved.cases).toHaveLength(generated.length);
    expect(generated.length).toBeGreaterThan(70);
  });

  it("TypeScript engine still matches the fixture the Kotlin port is tested against", () => {
    expect(saved.cases).toEqual(generated);
  });
});
