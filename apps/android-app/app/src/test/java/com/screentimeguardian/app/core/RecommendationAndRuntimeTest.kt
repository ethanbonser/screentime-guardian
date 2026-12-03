package com.screentimeguardian.app.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

private val NOW = LocalDate.of(2026, 6, 15)

class RecommendationParityTest {
    @Test
    fun matchesTypeScriptVectors() {
        val root = JSONObject(javaClass.classLoader!!.getResource("recommendation-vectors.json")!!.readText())
        val cases = root.getJSONArray("cases")
        assertTrue("fixture should be large", cases.length() > 70)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val inp = c.getJSONObject("input")
            val exp = c.getJSONObject("expect")
            val label = "case $i $inp"
            val r = RecommendationEngine.recommend(
                SleepAssessmentInput(
                    inp.getString("birthDate"),
                    Sex.fromWire(inp.getString("sex")),
                    inp.getDouble("avgSleepHours"),
                    inp.getDouble("sleepConsistencyScore"),
                    inp.getDouble("daytimeFatigueLevel"),
                ),
                NOW,
            )
            assertEquals(label, exp.getInt("ageYears"), r.ageYears)
            assertEquals(label, exp.getString("ageGroup"), r.ageGroup.wire)
            assertEquals(label, exp.getInt("baselineMinutes"), r.baselineMinutes)
            assertEquals(label, exp.getInt("recommendedMinutes"), r.recommendedMinutes)
            assertEquals(label, exp.getDouble("recommendedHours"), r.recommendedHours, 1e-9)
            assertEquals(label, exp.getDouble("sleepDeficitHours"), r.sleepDeficitHours, 1e-9)
            val presets = exp.getJSONArray("presetsMinutes").let { a -> (0 until a.length()).map { a.getInt(it) } }
            assertEquals(label, presets, r.presetsMinutes)
            val mults = exp.getJSONArray("factorMultipliers")
            assertEquals(label, mults.length(), r.factors.size)
            for (k in 0 until mults.length()) assertEquals(label, mults.getDouble(k), r.factors[k].multiplier, 1e-9)
        }
    }
}

class RecommendationEngineTest {
    private fun rec(
        birth: String = "01/1990", sex: Sex = Sex.UNSPECIFIED,
        sleep: Double = 8.0, cons: Double = 80.0, fatigue: Double = 1.0,
    ) = RecommendationEngine.recommend(SleepAssessmentInput(birth, sex, sleep, cons, fatigue), NOW)

    private fun code(block: () -> Unit): String? = try { block(); null } catch (e: RecommendationInputException) { e.code }

    @Test fun parsesAndRejectsBirthDates() {
        assertEquals(RecommendationEngine.ParsedBirthDate(6, 2010), RecommendationEngine.parseBirthDate("06/2010"))
        for (bad in listOf("13/2010", "00/2010", "2010/06", "06-2010", "", "6/10")) {
            assertEquals(bad, "invalid_birth_date", code { RecommendationEngine.parseBirthDate(bad) })
        }
        assertEquals("birth_date_in_future", code { rec(birth = "07/2026") })
        assertEquals("birth_date_implausible", code { rec(birth = "01/1800") })
    }

    @Test fun classifiesAtBoundaries() {
        assertEquals(AgeGroup.KID, rec(birth = "07/2013").ageGroup) // 12
        assertEquals(AgeGroup.TEEN, rec(birth = "06/2013").ageGroup) // 13
        assertEquals(AgeGroup.TEEN, rec(birth = "07/2008").ageGroup) // 17
        assertEquals(AgeGroup.ADULT, rec(birth = "06/2008").ageGroup) // 18
    }

    @Test fun enforcesTenMinuteMinimumAndPresets() {
        val r = rec(birth = "01/2025", sleep = 2.0, cons = 0.0, fatigue = 10.0)
        assertEquals(10, r.recommendedMinutes)
        assertEquals(listOf(10), r.presetsMinutes)
        val adult = rec()
        assertEquals(240, adult.recommendedMinutes)
        assertEquals(10, adult.presetsMinutes.first())
        assertEquals(240, adult.presetsMinutes.last())
    }

    @Test fun lessSleepNeverRaisesTheLimit() {
        val mins = listOf(9.0, 8.0, 7.0, 6.0, 5.0, 4.0, 3.0).map { rec(sleep = it).recommendedMinutes }
        for (i in 1 until mins.size) assertTrue(mins[i] <= mins[i - 1])
    }

    @Test fun validatesAnswers() {
        assertEquals("invalid_sleep_hours", code { rec(sleep = 25.0) })
        assertEquals("invalid_consistency_score", code { rec(cons = 101.0) })
        assertEquals("invalid_fatigue_level", code { rec(fatigue = 11.0) })
    }

    @Test fun explanationMentionsKeyNumbers() {
        val r = rec(sleep = 5.0, cons = 30.0, fatigue = 8.0)
        assertTrue(r.explanation.contains("5 hours of sleep"))
        assertTrue(r.explanation.contains(RecommendationEngine.formatMinutes(r.recommendedMinutes)))
    }
}

class GuardianRuntimeTest {
    @Test
    fun stateFlowStartsNullAndPublishesLatest() {
        GuardianRuntime.reset()
        assertNull(GuardianRuntime.snapshot.value)
        val state = TimerStateMachine.create(600.0, "2026-06-15")
        GuardianRuntime.publish(TimerSnapshot(state, "00:10:00", emptyList(), 0, false))
        val snap = GuardianRuntime.snapshot.value
        assertNotNull(snap)
        assertEquals("00:10:00", snap!!.display)
        GuardianRuntime.publish(snap.copy(display = "00:09:59"))
        assertEquals("00:09:59", GuardianRuntime.snapshot.value!!.display)
    }

    @Test
    fun commandsAreNoOpsWithoutService() {
        GuardianRuntime.reset()
        assertNull(GuardianRuntime.startActivity("a", RecoveryChoice.CHORE))
        assertNull(GuardianRuntime.claimReward("a"))
        assertNull(GuardianRuntime.setAllowanceMinutes(30))
    }
}
