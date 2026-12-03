package com.screentimeguardian.app.core

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneOffset
import java.util.TimeZone

/** Kotlin port of packages/shared-core/src/guardianEngine.ts. Keep behaviour identical. */

const val MAX_REWARD_CAP_LIMIT = 10

data class EngineResult(
    val state: TimerState,
    val effects: List<EffectType>,
    val tamperAnomaly: ClockAnomaly? = null,
    val appliedNow: Boolean = true,
)

sealed interface ClaimResult {
    val state: TimerState
    val effects: List<EffectType>

    data class Granted(override val state: TimerState, override val effects: List<EffectType>) : ClaimResult
    data class Rejected(
        val reason: String,
        override val state: TimerState,
        override val effects: List<EffectType>,
    ) : ClaimResult
}

private data class ActiveActivity(val choice: RecoveryChoice, val startedMonotonicMs: Long, val bootId: String?)

fun dayKeyFor(wallMs: Long, tzOffsetMinutes: Int): String =
    Instant.ofEpochMilli(wallMs + tzOffsetMinutes * 60_000L).atZone(ZoneOffset.UTC).toLocalDate().toString()

class GuardianEngine private constructor(
    timer: TimerState,
    private val guard: ClockGuard,
    private var clockOffsetMs: Long,
    private val claimed: MutableList<String>,
    private val active: MutableMap<String, ActiveActivity>,
    private var lastReward: ClockSample?,
    private var lastTamper: ClockSample?,
    var tamperCount: Int,
    private var allowanceConfigured: Boolean,
    private var pendingMaxRewards: Int?,
    private val tzOffsetMinutes: (Long) -> Int,
    private val cooldownSeconds: Double,
    private val tamperLockoutSeconds: Double,
) {
    var state: TimerState = timer
        private set

    /** false until the first allowance choice; later choices apply tomorrow. */
    val isAllowanceConfigured: Boolean get() = allowanceConfigured

    /** A raised reward cap waiting for the next day, or null. */
    val pendingMaxDailyRewards: Int? get() = pendingMaxRewards

    companion object {
        private val hostTz: (Long) -> Int = { ms -> TimeZone.getDefault().getOffset(ms) / 60_000 }

        fun fresh(
            dailyAllowanceSeconds: Double,
            wallMs: Long,
            guardOptions: ClockGuardOptions = ClockGuardOptions(),
            tz: (Long) -> Int = hostTz,
            maxDailyRewards: Int = GuardianConstants.DEFAULT_MAX_DAILY_REWARDS,
        ) = GuardianEngine(
            TimerStateMachine.create(dailyAllowanceSeconds, dayKeyFor(wallMs, tz(wallMs)), maxDailyRewards = maxDailyRewards),
            ClockGuard(guardOptions), 0L, mutableListOf(), mutableMapOf(), null, null, 0, false, null, tz,
            AntiCheat.DEFAULT_REWARD_COOLDOWN_SECONDS, AntiCheat.DEFAULT_TAMPER_LOCKOUT_SECONDS,
        )

        fun fromJson(
            json: JSONObject,
            guardOptions: ClockGuardOptions = ClockGuardOptions(),
            tz: (Long) -> Int = hostTz,
        ): GuardianEngine {
            val active = mutableMapOf<String, ActiveActivity>()
            json.getJSONObject("activeActivities").let { o ->
                for (id in o.keys()) {
                    val a = o.getJSONObject(id)
                    val choice = RecoveryChoice.fromWire(a.getString("choice")) ?: continue
                    active[id] = ActiveActivity(choice, a.getLong("startedMonotonicMs"), a.optString("bootId").ifEmpty { null })
                }
            }
            val claimed = mutableListOf<String>().also { l ->
                json.getJSONArray("claimedActivityIds").let { for (i in 0 until it.length()) l += it.getString(i) }
            }
            return GuardianEngine(
                timerFromJson(json.getJSONObject("timer")),
                ClockGuard(guardOptions, json.optJSONObject("lastSample")?.let(::sampleFromJson)),
                json.getLong("clockOffsetMs"), claimed, active,
                json.optJSONObject("lastRewardSample")?.let(::sampleFromJson),
                json.optJSONObject("lastTamperSample")?.let(::sampleFromJson),
                json.getInt("tamperCount"),
                json.optBoolean("allowanceConfigured", true), // old snapshots count as configured
                if (json.has("pendingMaxDailyRewards") && !json.isNull("pendingMaxDailyRewards")) json.getInt("pendingMaxDailyRewards") else null,
                tz,
                AntiCheat.DEFAULT_REWARD_COOLDOWN_SECONDS, AntiCheat.DEFAULT_TAMPER_LOCKOUT_SECONDS,
            )
        }

        private fun sampleToJson(s: ClockSample) =
            JSONObject().put("wallMs", s.wallMs).put("monotonicMs", s.monotonicMs).also { if (s.bootId != null) it.put("bootId", s.bootId) }

        private fun sampleFromJson(o: JSONObject) =
            ClockSample(o.getLong("wallMs"), o.getLong("monotonicMs"), o.optString("bootId").ifEmpty { null })

        private fun timerToJson(t: TimerState) = JSONObject()
            .put("status", t.status.wire).put("remainingSeconds", t.remainingSeconds)
            .put("dailyAllowanceSeconds", t.dailyAllowanceSeconds).put("warningThresholdSeconds", t.warningThresholdSeconds)
            .put("rewardsClaimedToday", t.rewardsClaimedToday).put("maxDailyRewards", t.maxDailyRewards)
            .put("rewardMinutesGrant", t.rewardMinutesGrant).put("dayKey", t.dayKey)

        private fun timerFromJson(o: JSONObject) = TimerState(
            TimerStatus.entries.first { it.wire == o.getString("status") },
            o.getDouble("remainingSeconds"), o.getDouble("dailyAllowanceSeconds"), o.getDouble("warningThresholdSeconds"),
            o.getInt("rewardsClaimedToday"), o.getInt("maxDailyRewards"), o.getInt("rewardMinutesGrant"), o.getString("dayKey"),
        )
    }

    /** Same JSON shape as the TypeScript EngineSnapshot (version 1). */
    fun toJson(): JSONObject {
        val act = JSONObject()
        for ((id, a) in active) {
            act.put(id, JSONObject().put("choice", a.choice.wire).put("startedMonotonicMs", a.startedMonotonicMs).also { if (a.bootId != null) it.put("bootId", a.bootId) })
        }
        return JSONObject()
            .put("version", 1).put("timer", timerToJson(state))
            .put("clockOffsetMs", clockOffsetMs)
            .put("claimedActivityIds", JSONArray(claimed))
            .put("activeActivities", act)
            .put("tamperCount", tamperCount)
            .put("allowanceConfigured", allowanceConfigured)
            .put("pendingMaxDailyRewards", pendingMaxRewards ?: JSONObject.NULL)
            .also { o ->
                guard.lastSample?.let { o.put("lastSample", sampleToJson(it)) }
                lastReward?.let { o.put("lastRewardSample", sampleToJson(it)) }
                lastTamper?.let { o.put("lastTamperSample", sampleToJson(it)) }
            }
    }

    fun trustedWallMs(sample: ClockSample) = sample.wallMs - clockOffsetMs

    /** Call when the screen turns on / the device resumes so idle time is neither charged nor flagged. */
    fun rebaseClock(sample: ClockSample) {
        guard.lastSample = sample
    }

    /**
     * Set the daily limit (min 10 minutes). Anti-refill rule: only the FIRST choice
     * applies immediately; afterwards today's remaining time can shrink but never
     * grows, a locked timer stays locked, and the new limit starts tomorrow.
     */
    fun setAllowanceMinutes(minutes: Int): EngineResult {
        val effects = mutableListOf<EffectType>()
        val first = !allowanceConfigured
        apply(TimerEvent.SetAllowance(minutes * 60.0, first), effects)
        allowanceConfigured = true
        return EngineResult(state, effects, appliedNow = first)
    }

    /** Daily reward cap 0..[MAX_REWARD_CAP_LIMIT]. Lowering applies now; raising applies tomorrow. */
    fun setMaxDailyRewards(cap: Int): EngineResult {
        val next = cap.coerceIn(0, MAX_REWARD_CAP_LIMIT)
        if (next <= state.maxDailyRewards) {
            pendingMaxRewards = null
            state = state.copy(maxDailyRewards = next)
            return EngineResult(state, emptyList(), appliedNow = true)
        }
        pendingMaxRewards = next
        return EngineResult(state, emptyList(), appliedNow = false)
    }

    fun tick(sample: ClockSample): EngineResult {
        val effects = mutableListOf<EffectType>()
        val clock = guard.check(sample)
        if (clock.tampered) {
            clockOffsetMs += clock.driftMs
            tamperCount += 1
            lastTamper = sample
        }
        val trusted = trustedWallMs(sample)
        apply(TimerEvent.NewDay(dayKeyFor(trusted, tzOffsetMinutes(trusted))), effects)
        if (EffectType.DAY_RESET in effects) {
            claimed.clear()
            pendingMaxRewards?.let { state = state.copy(maxDailyRewards = it); pendingMaxRewards = null }
        }
        apply(TimerEvent.Tick(clock.countedElapsedSeconds), effects)
        return EngineResult(state, effects, if (clock.tampered) clock.anomaly else null)
    }

    /** The engine, not the UI, owns the activity start time. */
    fun startActivity(activityId: String, choice: RecoveryChoice, sample: ClockSample): Int {
        active[activityId] = ActiveActivity(choice, sample.monotonicMs, sample.bootId)
        return choice.effectiveMinSeconds
    }

    private fun sameEpoch(refBoot: String?, refMono: Long, cur: ClockSample) =
        refBoot == cur.bootId && cur.monotonicMs >= refMono

    fun claimReward(activityId: String, sample: ClockSample, interactions: Int = 0): ClaimResult {
        val effects = mutableListOf<EffectType>()
        val act = active[activityId] ?: return ClaimResult.Rejected("unknown_activity", state, effects)

        effects += tick(sample).effects

        if (!sameEpoch(act.bootId, act.startedMonotonicMs, sample)) {
            active.remove(activityId)
            return ClaimResult.Rejected("activity_session_lost", state, effects)
        }

        val validation = AntiCheat.validateActivityCompletion(act.startedMonotonicMs, sample.monotonicMs, act.choice, interactions)
        fun since(ref: ClockSample?): Double? =
            if (ref != null && sameEpoch(ref.bootId, ref.monotonicMs, sample)) (sample.monotonicMs - ref.monotonicMs) / 1000.0 else null

        val rejection = AntiCheat.rewardRejection(
            state, validation, activityId, claimed, since(lastReward), since(lastTamper), cooldownSeconds, tamperLockoutSeconds,
        )
        if (rejection != null) {
            if (rejection == "activity_invalid") active.remove(activityId)
            return ClaimResult.Rejected(rejection, state, effects)
        }

        active.remove(activityId)
        claimed += activityId
        lastReward = sample
        apply(TimerEvent.GrantReward, effects)
        return ClaimResult.Granted(state, effects)
    }

    private fun apply(event: TimerEvent, into: MutableList<EffectType>) {
        val r = TimerStateMachine.reduce(state, event)
        state = r.state
        into += r.effects
    }
}
