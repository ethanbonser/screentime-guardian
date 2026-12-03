package com.screentimeguardian.app.core

/**
 * Kotlin port of packages/shared-core/src/timerStateMachine.ts.
 * Behaviour must stay identical; parity is checked by TimerStateMachineTest
 * against packages/shared-core/tests/fixtures/timer-vectors.json.
 */
object GuardianConstants {
    const val MIN_ALLOWED_MINUTES = 10
    const val REWARD_MINUTES_GRANT = 30
    const val DEFAULT_MAX_DAILY_REWARDS = 3
    const val DEFAULT_WARNING_SECONDS = 300.0
}

enum class TimerStatus(val wire: String) { ALLOWED("allowed"), WARNING("warning"), LOCKED("locked") }

enum class EffectType(val wire: String) {
    WARNING_ENTERED("warning_entered"),
    LOCKED("locked"),
    UNLOCKED("unlocked"),
    REWARD_GRANTED("reward_granted"),
    REWARD_REJECTED("reward_rejected"),
    DAY_RESET("day_reset"),
}

data class TimerState(
    val status: TimerStatus,
    val remainingSeconds: Double,
    val dailyAllowanceSeconds: Double,
    val warningThresholdSeconds: Double,
    val rewardsClaimedToday: Int,
    val maxDailyRewards: Int,
    val rewardMinutesGrant: Int,
    val dayKey: String,
)

sealed interface TimerEvent {
    data class Tick(val elapsedSeconds: Double) : TimerEvent
    data object GrantReward : TimerEvent
    data class NewDay(val dayKey: String) : TimerEvent
    data class SetAllowance(val seconds: Double, val applyNow: Boolean) : TimerEvent
}

data class TimerResult(val state: TimerState, val effects: List<EffectType>)

object TimerStateMachine {
    fun statusFor(remainingSeconds: Double, warningThresholdSeconds: Double): TimerStatus = when {
        remainingSeconds <= 0 -> TimerStatus.LOCKED
        remainingSeconds <= warningThresholdSeconds -> TimerStatus.WARNING
        else -> TimerStatus.ALLOWED
    }

    fun create(
        dailyAllowanceSeconds: Double,
        dayKey: String,
        warningThresholdSeconds: Double = GuardianConstants.DEFAULT_WARNING_SECONDS,
        maxDailyRewards: Int = GuardianConstants.DEFAULT_MAX_DAILY_REWARDS,
        rewardMinutesGrant: Int = GuardianConstants.REWARD_MINUTES_GRANT,
    ): TimerState {
        val allowance = maxOf(0.0, dailyAllowanceSeconds)
        return TimerState(
            status = statusFor(allowance, warningThresholdSeconds),
            remainingSeconds = allowance,
            dailyAllowanceSeconds = allowance,
            warningThresholdSeconds = warningThresholdSeconds,
            rewardsClaimedToday = 0,
            maxDailyRewards = maxDailyRewards,
            rewardMinutesGrant = rewardMinutesGrant,
            dayKey = dayKey,
        )
    }

    fun canClaimReward(s: TimerState) = s.rewardsClaimedToday < s.maxDailyRewards

    /** "HH:MM:SS", seconds rounded up so 00:00:00 only shows when locked. */
    fun formatRemaining(remainingSeconds: Double): String {
        val total = maxOf(0.0, Math.ceil(remainingSeconds)).toLong()
        return "%02d:%02d:%02d".format(total / 3600, (total % 3600) / 60, total % 60)
    }

    private fun transition(prev: TimerState, next: TimerState, out: MutableList<EffectType>) {
        if (prev.status == next.status) return
        if (next.status == TimerStatus.LOCKED) out += EffectType.LOCKED
        else if (next.status == TimerStatus.WARNING) out += EffectType.WARNING_ENTERED
        if (prev.status == TimerStatus.LOCKED && next.status != TimerStatus.LOCKED) out += EffectType.UNLOCKED
    }

    fun reduce(state: TimerState, event: TimerEvent): TimerResult {
        val effects = mutableListOf<EffectType>()
        when (event) {
            is TimerEvent.Tick -> {
                val elapsed = if (event.elapsedSeconds.isFinite()) maxOf(0.0, event.elapsedSeconds) else 0.0
                if (state.status == TimerStatus.LOCKED || elapsed == 0.0) return TimerResult(state, effects)
                val remaining = maxOf(0.0, state.remainingSeconds - elapsed)
                val next = state.copy(
                    remainingSeconds = remaining,
                    status = statusFor(remaining, state.warningThresholdSeconds),
                )
                transition(state, next, effects)
                return TimerResult(next, effects)
            }

            TimerEvent.GrantReward -> {
                if (!canClaimReward(state)) {
                    effects += EffectType.REWARD_REJECTED
                    return TimerResult(state, effects)
                }
                val remaining = state.remainingSeconds + state.rewardMinutesGrant * 60.0
                val next = state.copy(
                    remainingSeconds = remaining,
                    rewardsClaimedToday = state.rewardsClaimedToday + 1,
                    status = statusFor(remaining, state.warningThresholdSeconds),
                )
                effects += EffectType.REWARD_GRANTED
                transition(state, next, effects)
                return TimerResult(next, effects)
            }

            is TimerEvent.NewDay -> {
                if (event.dayKey == state.dayKey) return TimerResult(state, effects)
                val next = state.copy(
                    dayKey = event.dayKey,
                    remainingSeconds = state.dailyAllowanceSeconds,
                    rewardsClaimedToday = 0,
                    status = statusFor(state.dailyAllowanceSeconds, state.warningThresholdSeconds),
                )
                effects += EffectType.DAY_RESET
                transition(state, next, effects)
                return TimerResult(next, effects)
            }

            is TimerEvent.SetAllowance -> {
                val secs = if (event.seconds.isFinite()) event.seconds else state.dailyAllowanceSeconds
                val allowance = maxOf(GuardianConstants.MIN_ALLOWED_MINUTES * 60.0, secs)
                // Not applying now: today's time may shrink to the new limit but never grows.
                val remaining = if (event.applyNow) allowance else minOf(state.remainingSeconds, allowance)
                val next = state.copy(
                    dailyAllowanceSeconds = allowance,
                    remainingSeconds = remaining,
                    status = statusFor(remaining, state.warningThresholdSeconds),
                )
                transition(state, next, effects)
                return TimerResult(next, effects)
            }
        }
    }
}
