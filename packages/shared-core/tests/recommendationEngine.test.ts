import { describe, expect, it } from "vitest";
import {
  RecommendationInputError,
  ageInYears,
  classifyAge,
  parseBirthDate,
  recommendScreentime,
  formatMinutes,
  type SleepAssessmentInput,
} from "../src";

const NOW = new Date(2026, 5, 15); // 15 Jun 2026 (local)

const base: SleepAssessmentInput = {
  birthDate: "01/1990",
  sex: "unspecified",
  avgSleepHours: 8,
  sleepConsistencyScore: 80,
  daytimeFatigueLevel: 1,
};
const rec = (over: Partial<SleepAssessmentInput>) => recommendScreentime({ ...base, ...over }, NOW);
const errCode = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as RecommendationInputError).code;
  }
  return null;
};

describe("parseBirthDate", () => {
  it("parses MM/YYYY", () => {
    expect(parseBirthDate("06/2010")).toEqual({ month: 6, year: 2010 });
    expect(parseBirthDate(" 6/2010 ")).toEqual({ month: 6, year: 2010 });
  });
  it.each(["13/2010", "00/2010", "2010/06", "06-2010", "6/10", "", "ab/cdef"])("rejects %j", (v) => {
    expect(errCode(() => parseBirthDate(v))).toBe("invalid_birth_date");
  });
});

describe("ageInYears / classifyAge", () => {
  it("counts the birth month as reached on the 1st", () => {
    expect(ageInYears({ month: 6, year: 2010 }, NOW)).toBe(16); // June reached
    expect(ageInYears({ month: 7, year: 2010 }, NOW)).toBe(15); // July not yet
    expect(ageInYears({ month: 5, year: 2010 }, NOW)).toBe(16);
  });
  it("rejects future and implausible dates", () => {
    expect(errCode(() => ageInYears({ month: 7, year: 2026 }, NOW))).toBe("birth_date_in_future");
    expect(errCode(() => ageInYears({ month: 1, year: 2030 }, NOW))).toBe("birth_date_in_future");
    expect(errCode(() => ageInYears({ month: 1, year: 1800 }, NOW))).toBe("birth_date_implausible");
    expect(ageInYears({ month: 6, year: 2026 }, NOW)).toBe(0);
  });
  it("classifies at the boundaries", () => {
    expect(classifyAge(0)).toBe("kid");
    expect(classifyAge(12)).toBe("kid");
    expect(classifyAge(13)).toBe("teen");
    expect(classifyAge(17)).toBe("teen");
    expect(classifyAge(18)).toBe("adult");
    expect(classifyAge(80)).toBe("adult");
  });
  it("classifies through the full recommendation", () => {
    expect(rec({ birthDate: "07/2013" }).ageGroup).toBe("kid"); // 12
    expect(rec({ birthDate: "06/2013" }).ageGroup).toBe("teen"); // 13
    expect(rec({ birthDate: "07/2008" }).ageGroup).toBe("teen"); // 17
    expect(rec({ birthDate: "06/2008" }).ageGroup).toBe("adult"); // 18
  });
});

describe("recommendScreentime", () => {
  it("gives a well-rested adult the full baseline", () => {
    const r = rec({});
    expect(r.ageGroup).toBe("adult");
    expect(r.recommendedMinutes).toBe(240);
    expect(r.recommendedHours).toBe(4);
    expect(r.sleepDeficitHours).toBe(0);
  });

  it("scales baseline by age group", () => {
    const kid = rec({ birthDate: "01/2018", avgSleepHours: 11 }); // 8y
    const teen = rec({ birthDate: "01/2011", avgSleepHours: 9 }); // 15
    expect(kid.recommendedMinutes).toBeLessThan(teen.recommendedMinutes);
    expect(teen.recommendedMinutes).toBeLessThan(rec({}).recommendedMinutes);
  });

  it("reduces the limit as sleep shrinks (monotonic)", () => {
    const mins = [9, 8, 7, 6, 5, 4, 3].map((h) => rec({ avgSleepHours: h }).recommendedMinutes);
    for (let i = 1; i < mins.length; i++) expect(mins[i]!).toBeLessThanOrEqual(mins[i - 1]!);
    expect(mins[mins.length - 1]!).toBeLessThan(mins[0]!);
  });

  it("does not penalise oversleeping", () => {
    expect(rec({ avgSleepHours: 11 }).recommendedMinutes).toBe(rec({ avgSleepHours: 8 }).recommendedMinutes);
  });

  it("lowers the limit for poor consistency and high fatigue", () => {
    const good = rec({}).recommendedMinutes;
    expect(rec({ sleepConsistencyScore: 20 }).recommendedMinutes).toBeLessThan(good);
    expect(rec({ daytimeFatigueLevel: 9 }).recommendedMinutes).toBeLessThan(good);
    expect(rec({ sleepConsistencyScore: 20, daytimeFatigueLevel: 9 }).recommendedMinutes).toBeLessThan(
      rec({ sleepConsistencyScore: 20 }).recommendedMinutes,
    );
  });

  it("applies the small female sleep-target nudge only from age 13", () => {
    // adult with exactly 7h: male meets target, female is 15 min short.
    const male = rec({ sex: "male", avgSleepHours: 7 });
    const female = rec({ sex: "female", avgSleepHours: 7 });
    expect(male.sleepDeficitHours).toBe(0);
    expect(female.sleepDeficitHours).toBe(0.3);
    expect(female.recommendedMinutes).toBeLessThanOrEqual(male.recommendedMinutes);
    // child: no offset
    const kidF = rec({ birthDate: "01/2018", sex: "female", avgSleepHours: 9 });
    expect(kidF.sleepDeficitHours).toBe(0);
    expect(rec({ sex: "other", avgSleepHours: 7 }).sleepDeficitHours).toBe(0);
  });

  it("never goes below the 10 minute minimum", () => {
    const r = rec({
      birthDate: "01/2025", // 1 year old
      avgSleepHours: 2,
      sleepConsistencyScore: 0,
      daytimeFatigueLevel: 10,
    });
    expect(r.recommendedMinutes).toBe(10);
    expect(r.minAllowedMinutes).toBe(10);
    expect(r.presetsMinutes).toEqual([10]);
    const worstAdult = rec({ avgSleepHours: 0, sleepConsistencyScore: 0, daytimeFatigueLevel: 10 });
    expect(worstAdult.recommendedMinutes).toBeGreaterThanOrEqual(10);
  });

  it("builds sorted, unique presets from 10 up to the recommendation", () => {
    for (const over of [{}, { avgSleepHours: 5 }, { birthDate: "01/2014", avgSleepHours: 10 }]) {
      const r = rec(over);
      expect(r.presetsMinutes[0]).toBe(10);
      expect(r.presetsMinutes[r.presetsMinutes.length - 1]).toBe(r.recommendedMinutes);
      expect(new Set(r.presetsMinutes).size).toBe(r.presetsMinutes.length);
      expect([...r.presetsMinutes].sort((a, b) => a - b)).toEqual(r.presetsMinutes);
      expect(Math.max(...r.presetsMinutes)).toBeLessThanOrEqual(r.recommendedMinutes);
    }
  });

  it("explains the analysis in plain language with the key numbers", () => {
    const r = rec({ avgSleepHours: 5, sleepConsistencyScore: 30, daytimeFatigueLevel: 8 });
    expect(r.explanation).toContain("5 hours of sleep");
    expect(r.explanation).toContain(formatMinutes(r.recommendedMinutes));
    expect(r.explanation).toMatch(/irregular/);
    expect(r.explanation).toMatch(/tiredness/);
    expect(r.factors.map((f) => f.id)).toEqual(["age_baseline", "sleep_duration", "sleep_consistency", "daytime_fatigue"]);
    expect(r.highlights.length).toBeGreaterThanOrEqual(3);
    const ok = rec({});
    expect(ok.explanation).toMatch(/healthy range/);
  });

  it("validates sleep answers", () => {
    expect(errCode(() => rec({ avgSleepHours: -1 }))).toBe("invalid_sleep_hours");
    expect(errCode(() => rec({ avgSleepHours: 25 }))).toBe("invalid_sleep_hours");
    expect(errCode(() => rec({ avgSleepHours: NaN }))).toBe("invalid_sleep_hours");
    expect(errCode(() => rec({ sleepConsistencyScore: 101 }))).toBe("invalid_consistency_score");
    expect(errCode(() => rec({ daytimeFatigueLevel: 11 }))).toBe("invalid_fatigue_level");
    expect(errCode(() => rec({ birthDate: "nope" }))).toBe("invalid_birth_date");
  });
});

describe("formatMinutes", () => {
  it("formats", () => {
    expect(formatMinutes(10)).toBe("10m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(90)).toBe("1h 30m");
  });
});
