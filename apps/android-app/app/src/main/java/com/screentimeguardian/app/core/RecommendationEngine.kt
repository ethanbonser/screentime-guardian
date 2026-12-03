package com.screentimeguardian.app.core

import java.time.LocalDate

/**
 * Kotlin port of packages/shared-core/src/recommendationEngine.ts.
 * Numeric output must match; parity is checked against
 * packages/shared-core/tests/fixtures/recommendation-vectors.json.
 */
enum class AgeGroup(val wire: String) { KID("kid"), TEEN("teen"), ADULT("adult") }

enum class Sex(val wire: String) {
    FEMALE("female"), MALE("male"), OTHER("other"), UNSPECIFIED("unspecified");

    companion object {
        fun fromWire(w: String) = entries.firstOrNull { it.wire == w } ?: UNSPECIFIED
    }
}

data class SleepAssessmentInput(
    /** "MM/YYYY" */
    val birthDate: String,
    val sex: Sex,
    val avgSleepHours: Double,
    /** 0-100 */
    val sleepConsistencyScore: Double,
    /** 0-10 */
    val daytimeFatigueLevel: Double,
)

data class RecommendationFactor(val id: String, val label: String, val multiplier: Double, val detail: String)

data class ScreentimeRecommendation(
    val ageYears: Int,
    val ageGroup: AgeGroup,
    val baselineMinutes: Int,
    val recommendedMinutes: Int,
    val recommendedHours: Double,
    val minAllowedMinutes: Int,
    val presetsMinutes: List<Int>,
    val recommendedSleepMinHours: Int,
    val recommendedSleepMaxHours: Int,
    val sleepDeficitHours: Double,
    val factors: List<RecommendationFactor>,
    val explanation: String,
    val highlights: List<String>,
)

class RecommendationInputException(val code: String, message: String) : IllegalArgumentException(message)

object RecommendationEngine {
    private const val FEMALE_SLEEP_TARGET_OFFSET_H = 0.25
    private val PRESET_STEPS = listOf(10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360)
    private val BIRTH = Regex("^\\s*(\\d{1,2})/(\\d{4})\\s*$")

    data class ParsedBirthDate(val month: Int, val year: Int)

    /** Parse "MM/YYYY" (1-digit month tolerated). */
    fun parseBirthDate(value: String): ParsedBirthDate {
        val m = BIRTH.matchEntire(value)
            ?: throw RecommendationInputException("invalid_birth_date", "Birth date must look like MM/YYYY, got \"$value\".")
        val month = m.groupValues[1].toInt()
        if (month < 1 || month > 12) throw RecommendationInputException("invalid_birth_date", "Month must be 01-12.")
        return ParsedBirthDate(month, m.groupValues[2].toInt())
    }

    /** Whole years; the birthday is the 1st of the birth month. */
    fun ageInYears(birth: ParsedBirthDate, now: LocalDate): Int {
        if (birth.year > now.year || (birth.year == now.year && birth.month > now.monthValue)) {
            throw RecommendationInputException("birth_date_in_future", "Birth date is in the future.")
        }
        val age = now.year - birth.year - (if (now.monthValue < birth.month) 1 else 0)
        if (age > 120) throw RecommendationInputException("birth_date_implausible", "Birth date implies an age over 120.")
        return age
    }

    fun classifyAge(age: Int) = when {
        age < 13 -> AgeGroup.KID
        age < 18 -> AgeGroup.TEEN
        else -> AgeGroup.ADULT
    }

    fun baselineMinutesFor(age: Int) = when {
        age < 2 -> GuardianConstants.MIN_ALLOWED_MINUTES
        age <= 5 -> 60
        age <= 8 -> 90
        age <= 12 -> 120
        age <= 15 -> 150
        age <= 17 -> 180
        else -> 240
    }

    fun recommendedSleepRange(age: Int): Pair<Int, Int> = when {
        age < 3 -> 11 to 14
        age <= 5 -> 10 to 13
        age <= 12 -> 9 to 12
        age <= 17 -> 8 to 10
        else -> 7 to 9
    }

    fun formatMinutes(minutes: Int): String {
        val h = minutes / 60
        val m = minutes % 60
        return when {
            h == 0 -> "${m}m"
            m == 0 -> "${h}h"
            else -> "${h}h ${m}m"
        }
    }

    /** JS Math.round semantics (half up) so results match the TypeScript engine. */
    private fun jsRound(x: Double) = Math.floor(x + 0.5)

    private fun round1(n: Double) = jsRound(n * 10) / 10

    private fun num(d: Double) = if (d == Math.floor(d) && !d.isInfinite()) d.toLong().toString() else d.toString()

    private fun consistencyMultiplier(score: Double) = when {
        score >= 90 -> 1.03
        score >= 75 -> 1.0
        score >= 60 -> 0.96
        score >= 40 -> 0.92
        else -> 0.88
    }

    private fun fatigueMultiplier(level: Double) = when {
        level <= 2 -> 1.0
        level <= 4 -> 0.97
        level <= 6 -> 0.93
        level <= 8 -> 0.88
        else -> 0.84
    }

    fun buildPresets(recommendedMinutes: Int): List<Int> {
        val set = sortedSetOf(GuardianConstants.MIN_ALLOWED_MINUTES, recommendedMinutes)
        PRESET_STEPS.filter { it in GuardianConstants.MIN_ALLOWED_MINUTES..recommendedMinutes }.forEach(set::add)
        return set.toList()
    }

    private fun validate(i: SleepAssessmentInput) {
        if (!i.avgSleepHours.isFinite() || i.avgSleepHours < 0 || i.avgSleepHours > 24) {
            throw RecommendationInputException("invalid_sleep_hours", "avgSleepHours must be 0-24.")
        }
        if (!i.sleepConsistencyScore.isFinite() || i.sleepConsistencyScore < 0 || i.sleepConsistencyScore > 100) {
            throw RecommendationInputException("invalid_consistency_score", "sleepConsistencyScore must be 0-100.")
        }
        if (!i.daytimeFatigueLevel.isFinite() || i.daytimeFatigueLevel < 0 || i.daytimeFatigueLevel > 10) {
            throw RecommendationInputException("invalid_fatigue_level", "daytimeFatigueLevel must be 0-10.")
        }
    }

    fun recommend(input: SleepAssessmentInput, now: LocalDate = LocalDate.now()): ScreentimeRecommendation {
        validate(input)
        val birth = parseBirthDate(input.birthDate)
        val age = ageInYears(birth, now)
        val group = classifyAge(age)
        val baseline = baselineMinutesFor(age)

        val (sleepMin, sleepMax) = recommendedSleepRange(age)
        val femaleOffset = if (input.sex == Sex.FEMALE && age >= 13) FEMALE_SLEEP_TARGET_OFFSET_H else 0.0
        val targetMin = sleepMin + femaleOffset
        val deficit = maxOf(0.0, targetMin - input.avgSleepHours)

        val sleepMult = 1 - minOf(0.4, deficit * 0.12)
        val consMult = consistencyMultiplier(input.sleepConsistencyScore)
        val fatMult = fatigueMultiplier(input.daytimeFatigueLevel)
        val combined = minOf(1.05, maxOf(0.45, sleepMult * consMult * fatMult))

        val rounded = (jsRound(baseline * combined / 5) * 5).toInt()
        val recommended = maxOf(GuardianConstants.MIN_ALLOWED_MINUTES, rounded)

        val factors = listOf(
            RecommendationFactor("age_baseline", "Age", 1.0, "$age-year-old ${group.wire}: starting point of ${formatMinutes(baseline)} a day."),
            RecommendationFactor(
                "sleep_duration", "Sleep duration", jsRound(sleepMult * 100) / 100,
                if (deficit > 0) "Averaging ${num(input.avgSleepHours)}h vs ${num(round1(targetMin))}h+ needed (${num(round1(deficit))}h short)."
                else "Averaging ${num(input.avgSleepHours)}h meets the ${num(round1(targetMin))}h+ target.",
            ),
            RecommendationFactor("sleep_consistency", "Sleep consistency", consMult, "Consistency score ${num(input.sleepConsistencyScore)}/100."),
            RecommendationFactor("daytime_fatigue", "Daytime fatigue", fatMult, "Fatigue level ${num(input.daytimeFatigueLevel)}/10."),
        )

        val highlights = listOf(
            "${group.wire.replaceFirstChar { it.uppercase() }} ($age years)",
            if (deficit > 0) "Sleep is ${num(round1(deficit))}h below target" else "Sleep meets the $sleepMin-${sleepMax}h range",
            "Recommended: ${formatMinutes(recommended)} per day",
        )

        val parts = mutableListOf("For a $age-year-old ${group.wire}, we start from ${formatMinutes(baseline)} of recreational screen time a day.")
        parts += if (deficit > 0) {
            "You average ${num(input.avgSleepHours)} hours of sleep against a target of ${num(round1(targetMin))}–$sleepMax, so we lowered the limit to protect rest."
        } else {
            "Your ${num(input.avgSleepHours)} hours of sleep is in a healthy range, so sleep did not reduce your limit."
        }
        if (consMult < 1) parts += "An irregular sleep schedule trims it slightly further."
        if (fatMult < 1) parts += "Daytime tiredness also trims it, since screens late in the day can worsen sleep."
        if (consMult > 1) parts += "A very regular sleep schedule earns a small bonus."
        parts += "Your recommended daily limit is ${formatMinutes(recommended)}. You can pick anything from ${GuardianConstants.MIN_ALLOWED_MINUTES} minutes up to that."
        parts += "This is a general wellness guideline, not medical advice."

        return ScreentimeRecommendation(
            ageYears = age, ageGroup = group, baselineMinutes = baseline,
            recommendedMinutes = recommended,
            recommendedHours = jsRound(recommended / 60.0 * 100) / 100,
            minAllowedMinutes = GuardianConstants.MIN_ALLOWED_MINUTES,
            presetsMinutes = buildPresets(recommended),
            recommendedSleepMinHours = sleepMin, recommendedSleepMaxHours = sleepMax,
            sleepDeficitHours = round1(deficit),
            factors = factors, explanation = parts.joinToString(" "), highlights = highlights,
        )
    }
}
