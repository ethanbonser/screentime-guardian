package com.screentimeguardian.app.core

import android.content.Context
import org.json.JSONObject

/** Persists the engine snapshot (same JSON shape as the TypeScript EngineSnapshot) in SharedPreferences. */
class TimerStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("guardian_engine", Context.MODE_PRIVATE)

    fun load(guard: ClockGuardOptions = ClockGuardOptions()): GuardianEngine? {
        val raw = prefs.getString(KEY, null) ?: return null
        return runCatching { GuardianEngine.fromJson(JSONObject(raw), guard) }.getOrNull() // corrupt -> start fresh
    }

    fun save(engine: GuardianEngine) {
        prefs.edit().putString(KEY, engine.toJson().toString()).apply()
    }

    /** User's chosen daily limit in minutes (set during onboarding). */
    var allowanceMinutes: Int
        get() = prefs.getInt("allowance_minutes", 60)
        set(value) = prefs.edit().putInt("allowance_minutes", maxOf(GuardianConstants.MIN_ALLOWED_MINUTES, value)).apply()

    private companion object {
        const val KEY = "snapshot"
    }
}
