package com.screentimeguardian.app.core

/** Kotlin port of packages/shared-core/src/antiCheat.ts. */

/**
 * wallMs = System.currentTimeMillis(); monotonicMs = SystemClock.elapsedRealtime()
 * (keeps counting in deep sleep, resets on reboot); bootId = Settings.Global.BOOT_COUNT.
 */
data class ClockSample(val wallMs: Long, val monotonicMs: Long, val bootId: String? = null)

enum class ClockAnomaly(val wire: String) {
    CLOCK_BACKWARDS("clock_backwards"),
    CLOCK_JUMP_FORWARD("clock_jump_forward"),
    MONOTONIC_RESET("monotonic_reset"),
}

data class ClockCheckResult(
    val countedElapsedSeconds: Double,
    val anomaly: ClockAnomaly?,
    val tampered: Boolean,
    val driftMs: Long,
)

data class ClockGuardOptions(
    val backwardsToleranceMs: Long = 2_000,
    val forwardToleranceMs: Long = 5 * 60_000,
    val maxCountableGapSeconds: Double = 60.0,
    /** false = charge nothing when the monotonic source restarted (machine was off). */
    val chargeWallOnBootChange: Boolean = false,
)

class ClockGuard(private val opts: ClockGuardOptions = ClockGuardOptions(), var lastSample: ClockSample? = null) {

    private fun cap(ms: Long): Double = minOf(maxOf(ms, 0L) / 1000.0, opts.maxCountableGapSeconds)

    fun check(cur: ClockSample): ClockCheckResult {
        val prev = lastSample
        lastSample = cur
        if (prev == null) return ClockCheckResult(0.0, null, false, 0)

        val dWall = cur.wallMs - prev.wallMs
        val dMono = cur.monotonicMs - prev.monotonicMs
        val sameBoot = prev.bootId == cur.bootId && dMono >= 0

        if (sameBoot) {
            val drift = dWall - dMono
            if (drift < -opts.backwardsToleranceMs) {
                return ClockCheckResult(cap(dMono), ClockAnomaly.CLOCK_BACKWARDS, true, drift)
            }
            if (drift > opts.forwardToleranceMs) {
                return ClockCheckResult(cap(dMono), ClockAnomaly.CLOCK_JUMP_FORWARD, true, drift)
            }
            return ClockCheckResult(cap(dMono), null, false, 0)
        }

        if (dWall < -opts.backwardsToleranceMs) {
            return ClockCheckResult(0.0, ClockAnomaly.CLOCK_BACKWARDS, true, dWall)
        }
        if (opts.chargeWallOnBootChange && dWall > opts.forwardToleranceMs) {
            return ClockCheckResult(0.0, ClockAnomaly.CLOCK_JUMP_FORWARD, true, dWall)
        }
        return ClockCheckResult(
            if (opts.chargeWallOnBootChange) cap(dWall) else 0.0,
            ClockAnomaly.MONOTONIC_RESET,
            false,
            0,
        )
    }
}

/** The five recovery options. Durations mirror DEFAULT_ACTIVITY_REQUIREMENTS. */
enum class RecoveryChoice(val wire: String, val minDurationSeconds: Int, val minInteractions: Int = 0) {
    CHORE("chore", 5 * 60),
    ACTIVITY("activity", 5 * 60),
    BREAK("break", 3 * 60),
    MEDIA_MESSAGE("media_message", 60),
    BRAIN_GAME("brain_game", 90, 5);

    /** Absolute floor so no activity can complete faster than 30s. */
    val effectiveMinSeconds: Int get() = maxOf(minDurationSeconds, MIN_ACTIVITY_SECONDS_FLOOR)

    companion object {
        const val MIN_ACTIVITY_SECONDS_FLOOR = 30
        fun fromWire(w: String) = entries.firstOrNull { it.wire == w }
    }
}

enum class ActivityRejection { INVALID_TIMESTAMPS, TOO_FAST, INSUFFICIENT_INTERACTIONS }

data class ActivityValidation(val valid: Boolean, val reason: ActivityRejection?, val elapsedSeconds: Double)

object AntiCheat {
    const val DEFAULT_REWARD_COOLDOWN_SECONDS = 60.0
    const val DEFAULT_TAMPER_LOCKOUT_SECONDS = 600.0

    fun validateActivityCompletion(
        startedMonotonicMs: Long,
        completedMonotonicMs: Long,
        choice: RecoveryChoice,
        interactions: Int = 0,
    ): ActivityValidation {
        if (completedMonotonicMs < startedMonotonicMs) {
            return ActivityValidation(false, ActivityRejection.INVALID_TIMESTAMPS, 0.0)
        }
        val elapsed = (completedMonotonicMs - startedMonotonicMs) / 1000.0
        if (elapsed < choice.effectiveMinSeconds) return ActivityValidation(false, ActivityRejection.TOO_FAST, elapsed)
        if (interactions < choice.minInteractions) {
            return ActivityValidation(false, ActivityRejection.INSUFFICIENT_INTERACTIONS, elapsed)
        }
        return ActivityValidation(true, null, elapsed)
    }

    /** Returns null when eligible, otherwise the rejection reason (wire string). */
    fun rewardRejection(
        timer: TimerState,
        activity: ActivityValidation,
        activityId: String,
        claimedActivityIds: Collection<String>,
        secondsSinceLastReward: Double?,
        secondsSinceTamper: Double?,
        cooldownSeconds: Double = DEFAULT_REWARD_COOLDOWN_SECONDS,
        tamperLockoutSeconds: Double = DEFAULT_TAMPER_LOCKOUT_SECONDS,
    ): String? = when {
        !TimerStateMachine.canClaimReward(timer) -> "daily_cap_reached"
        activityId in claimedActivityIds -> "duplicate_claim"
        !activity.valid -> "activity_invalid"
        secondsSinceTamper != null && secondsSinceTamper < tamperLockoutSeconds -> "tamper_lockout"
        secondsSinceLastReward != null && secondsSinceLastReward < cooldownSeconds -> "cooldown_active"
        else -> null
    }
}
