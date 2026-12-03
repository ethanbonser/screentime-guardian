package com.screentimeguardian.app.core

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow

/** What the Compose UI observes. */
data class TimerSnapshot(
    val state: TimerState,
    /** "HH:MM:SS" */
    val display: String,
    /** Effects produced by the update that created this snapshot. */
    val effects: List<EffectType>,
    val tamperCount: Int,
    /** True while locked but "Display over other apps" is not granted. */
    val overlayPermissionMissing: Boolean,
    /** false until the first allowance choice (applies now); true after (changes apply tomorrow). */
    val allowanceConfigured: Boolean = true,
    /** Raised reward cap that starts tomorrow, or null. */
    val pendingMaxDailyRewards: Int? = null,
)

/**
 * Process-wide bridge between [TimerForegroundService] and Jetpack Compose (ui/ package).
 *
 * Compose usage: `val snap by GuardianRuntime.snapshot.collectAsState()`.
 * `snapshot` is null until the service has produced its first tick.
 * Commands return null when the service is not running; call them from the main thread.
 */
object GuardianRuntime {
    private val _snapshot = MutableStateFlow<TimerSnapshot?>(null)
    val snapshot: StateFlow<TimerSnapshot?> = _snapshot.asStateFlow()

    /** One-shot effects (locked, unlocked, reward_granted, ...) for toasts/haptics. */
    private val _effects = MutableSharedFlow<List<EffectType>>(extraBufferCapacity = 16)
    val effects: SharedFlow<List<EffectType>> = _effects.asSharedFlow()

    internal var service: TimerForegroundService? = null

    internal fun publish(s: TimerSnapshot) {
        _snapshot.value = s
        if (s.effects.isNotEmpty()) _effects.tryEmit(s.effects)
    }

    /** For tests and previews. */
    internal fun reset() {
        _snapshot.value = null
        service = null
    }

    /** First call applies now; later calls only change tomorrow's limit (no free refills). */
    fun setAllowanceMinutes(minutes: Int) = service?.setAllowanceMinutes(minutes)

    /** 0-10. Lowering applies now; raising applies from tomorrow. */
    fun setMaxDailyRewards(cap: Int) = service?.setMaxDailyRewards(cap)

    /** @return minimum seconds the activity must run, or null if the service is down. */
    fun startActivity(activityId: String, choice: RecoveryChoice): Int? = service?.startActivity(activityId, choice)

    fun claimReward(activityId: String, interactions: Int = 0): ClaimResult? =
        service?.claimReward(activityId, interactions)
}
