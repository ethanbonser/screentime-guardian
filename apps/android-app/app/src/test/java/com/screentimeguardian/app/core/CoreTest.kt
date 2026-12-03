package com.screentimeguardian.app.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val T0 = 1_781_524_800_000L // 2026-06-15T12:00:00Z
private val UTC: (Long) -> Int = { 0 }

class TimerStateMachineParityTest {
    @Test
    fun sharedVectorsMatchTypeScript() {
        val text = javaClass.classLoader!!.getResource("timer-vectors.json")!!.readText()
        val cases = JSONObject(text).getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val init = c.getJSONObject("initial")
            var state = TimerStateMachine.create(
                init.getDouble("dailyAllowanceSeconds"),
                init.getString("dayKey"),
                maxDailyRewards = init.optInt("maxDailyRewards", GuardianConstants.DEFAULT_MAX_DAILY_REWARDS),
            )
            val effects = mutableListOf<String>()
            val events = c.getJSONArray("events")
            for (j in 0 until events.length()) {
                val e = events.getJSONObject(j)
                val event = when (e.getString("type")) {
                    "tick" -> TimerEvent.Tick(e.getDouble("elapsedSeconds"))
                    "grant_reward" -> TimerEvent.GrantReward
                    "new_day" -> TimerEvent.NewDay(e.getString("dayKey"))
                    else -> error("unknown event")
                }
                val r = TimerStateMachine.reduce(state, event)
                state = r.state
                effects += r.effects.map { it.wire }
            }
            val expect = c.getJSONObject("expect")
            val name = c.getString("name")
            assertEquals(name, expect.getString("status"), state.status.wire)
            assertEquals(name, expect.getDouble("remainingSeconds"), state.remainingSeconds, 1e-9)
            assertEquals(name, expect.getInt("rewardsClaimedToday"), state.rewardsClaimedToday)
            val want = expect.getJSONArray("effects").let { a -> (0 until a.length()).map { a.getString(it) } }
            assertEquals(name, want, effects)
        }
    }

    @Test
    fun allowanceHasTenMinuteFloor() {
        val s = TimerStateMachine.create(3600.0, "d")
        val r = TimerStateMachine.reduce(s, TimerEvent.SetAllowance(30.0, true))
        assertEquals(600.0, r.state.remainingSeconds, 0.0)
    }

    @Test
    fun formatsRemaining() {
        assertEquals("00:00:00", TimerStateMachine.formatRemaining(0.0))
        assertEquals("00:00:01", TimerStateMachine.formatRemaining(0.2))
        assertEquals("01:01:01", TimerStateMachine.formatRemaining(3661.0))
    }
}

class ClockGuardTest {
    private fun s(wall: Long, mono: Long, boot: String? = null) = ClockSample(wall, mono, boot)

    @Test
    fun detectsBackwardsAndForwardJumps() {
        val g = ClockGuard()
        g.check(s(T0, 0))
        val back = g.check(s(T0 - 3_600_000, 1000))
        assertEquals(ClockAnomaly.CLOCK_BACKWARDS, back.anomaly)
        assertTrue(back.tampered)
        assertEquals(1.0, back.countedElapsedSeconds, 0.0)

        val g2 = ClockGuard()
        g2.check(s(T0, 0))
        assertEquals(ClockAnomaly.CLOCK_JUMP_FORWARD, g2.check(s(T0 + 86_400_000, 1000)).anomaly)
    }

    @Test
    fun rebootIsNotTamperingButBackwardsWallAfterRebootIs() {
        val g = ClockGuard()
        g.check(s(T0, 5_000_000))
        val r = g.check(s(T0 + 120_000, 1000))
        assertEquals(ClockAnomaly.MONOTONIC_RESET, r.anomaly)
        assertFalse(r.tampered)

        val g2 = ClockGuard()
        g2.check(s(T0, 5_000_000))
        assertTrue(g2.check(s(T0 - 86_400_000, 1000)).tampered)
    }

    @Test
    fun capsLongGaps() {
        val g = ClockGuard()
        g.check(s(T0, 0))
        assertEquals(60.0, g.check(s(T0 + 1_800_000, 1_800_000)).countedElapsedSeconds, 0.0)
    }
}

class GuardianEngineTest {
    private var wall = T0
    private var mono = 10_000L
    private fun sample() = ClockSample(wall, mono, "b1")
    private fun advance(ms: Long) { wall += ms; mono += ms }
    private fun runFor(e: GuardianEngine, seconds: Int) = repeat(seconds) { advance(1000); e.tick(sample()) }

    private fun locked(): GuardianEngine {
        val e = GuardianEngine.fresh(60.0, T0, tz = UTC, maxDailyRewards = 2)
        e.tick(sample())
        runFor(e, 60)
        assertEquals(TimerStatus.LOCKED, e.state.status)
        return e
    }

    @Test
    fun instantCompletionIsRejected() {
        val e = locked()
        e.startActivity("x", RecoveryChoice.CHORE, sample())
        advance(500)
        val r = e.claimReward("x", sample())
        assertTrue(r is ClaimResult.Rejected && r.reason == "activity_invalid")
        assertEquals(TimerStatus.LOCKED, e.state.status)
    }

    @Test
    fun grantsThirtyMinutesAfterMinimumDuration() {
        val e = locked()
        e.startActivity("x", RecoveryChoice.MEDIA_MESSAGE, sample())
        runFor(e, 60)
        assertTrue(e.claimReward("x", sample()) is ClaimResult.Granted)
        assertEquals(1800.0, e.state.remainingSeconds, 0.0)
        assertEquals(TimerStatus.ALLOWED, e.state.status)
    }

    @Test
    fun dailyCapIsEnforced() {
        val e = locked()
        fun claim(id: String): ClaimResult {
            e.startActivity(id, RecoveryChoice.MEDIA_MESSAGE, sample())
            runFor(e, 60)
            return e.claimReward(id, sample())
        }
        assertTrue(claim("a") is ClaimResult.Granted)
        assertTrue(claim("b") is ClaimResult.Granted)
        val third = claim("c")
        assertTrue(third is ClaimResult.Rejected && third.reason == "daily_cap_reached")
    }

    @Test
    fun clockJumpForwardDoesNotResetDay() {
        val e = locked()
        wall += 24 * 3_600_000L
        advance(1000)
        val r = e.tick(sample())
        assertFalse(EffectType.DAY_RESET in r.effects)
        assertEquals(TimerStatus.LOCKED, e.state.status)
        runFor(e, 30)
        assertEquals(TimerStatus.LOCKED, e.state.status)
    }

    @Test
    fun jsonRoundTripPreservesState() {
        val e = locked()
        e.startActivity("x", RecoveryChoice.BRAIN_GAME, sample())
        val restored = GuardianEngine.fromJson(JSONObject(e.toJson().toString()), tz = UTC)
        assertEquals(e.state, restored.state)
        assertEquals(e.toJson().toString(), restored.toJson().toString())
    }
}

class AntiRefillTest {
    private var wall = T0
    private var mono = 10_000L
    private fun sample() = ClockSample(wall, mono, "b1")
    private fun advance(ms: Long) { wall += ms; mono += ms }
    private fun runFor(e: GuardianEngine, seconds: Int) = repeat(seconds) { advance(1000); e.tick(sample()) }

    @Test
    fun firstChoiceAppliesNowLaterChoicesNeverRefill() {
        val e = GuardianEngine.fresh(3600.0, T0, tz = UTC)
        e.tick(sample())
        assertTrue(e.setAllowanceMinutes(30).appliedNow)
        assertEquals(1800.0, e.state.remainingSeconds, 0.0)
        runFor(e, 600)
        val again = e.setAllowanceMinutes(240)
        assertFalse(again.appliedNow)
        assertEquals(1200.0, e.state.remainingSeconds, 0.0)
        assertEquals(240 * 60.0, e.state.dailyAllowanceSeconds, 0.0)
    }

    @Test
    fun cannotUnlockByPickingAPreset() {
        val e = GuardianEngine.fresh(600.0, T0, tz = UTC)
        e.tick(sample())
        e.setAllowanceMinutes(10)
        runFor(e, 600)
        assertEquals(TimerStatus.LOCKED, e.state.status)
        e.setAllowanceMinutes(360)
        assertEquals(TimerStatus.LOCKED, e.state.status)
        assertEquals(0.0, e.state.remainingSeconds, 0.0)
    }

    @Test
    fun loweringShrinksRemaining() {
        val e = GuardianEngine.fresh(7200.0, T0, tz = UTC)
        e.setAllowanceMinutes(120)
        e.setAllowanceMinutes(30)
        assertEquals(1800.0, e.state.remainingSeconds, 0.0)
    }

    @Test
    fun maxRewardsLowerNowRaiseTomorrow() {
        val e = GuardianEngine.fresh(3600.0, T0, tz = UTC)
        assertEquals(3, e.state.maxDailyRewards)
        assertTrue(e.setMaxDailyRewards(1).appliedNow)
        assertEquals(1, e.state.maxDailyRewards)
        assertFalse(e.setMaxDailyRewards(8).appliedNow)
        assertEquals(1, e.state.maxDailyRewards)
        e.tick(sample())
        repeat(1440 + 4) { advance(30_000); e.tick(sample()) }
        assertEquals(8, e.state.maxDailyRewards)
    }

    @Test
    fun flagsSurviveJsonRoundTripAndOldSnapshotsCountAsConfigured() {
        val e = GuardianEngine.fresh(3600.0, T0, tz = UTC)
        e.setAllowanceMinutes(30)
        e.setMaxDailyRewards(9)
        val restored = GuardianEngine.fromJson(JSONObject(e.toJson().toString()), tz = UTC)
        assertFalse(restored.setAllowanceMinutes(90).appliedNow)
        assertEquals(e.toJson().getInt("pendingMaxDailyRewards"), 9)

        val old = JSONObject(GuardianEngine.fresh(3600.0, T0, tz = UTC).toJson().toString())
        old.remove("allowanceConfigured")
        old.remove("pendingMaxDailyRewards")
        assertFalse(GuardianEngine.fromJson(old, tz = UTC).setAllowanceMinutes(90).appliedNow)
    }
}

