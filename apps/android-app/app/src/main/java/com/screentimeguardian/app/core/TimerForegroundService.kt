package com.screentimeguardian.app.core

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings

/**
 * Foreground service that owns the countdown. It ticks once a second while the
 * screen is on, persists state, shows the blur lock overlay at 00:00:00 and
 * removes it when a valid recovery activity is completed.
 */
class TimerForegroundService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var store: TimerStore
    private lateinit var engine: GuardianEngine
    private lateinit var overlay: LockOverlayController
    private lateinit var power: PowerManager
    private var ticks = 0
    private var lastNotifiedMinute = -1
    private var lastStatus: TimerStatus? = null

    private val tickRunnable = object : Runnable {
        override fun run() {
            tick()
            handler.postDelayed(this, 1000)
        }
    }

    /** Re-baseline when the screen turns on so time while off is neither charged nor flagged as tampering. */
    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    engine.rebaseClock(sample())
                    tick()
                }
                Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> tick() // let the guard judge it
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        store = TimerStore(this)
        power = getSystemService(Context.POWER_SERVICE) as PowerManager
        overlay = LockOverlayController(this)
        val s = sample()
        engine = store.load() ?: GuardianEngine.fresh(store.allowanceMinutes * 60.0, s.wallMs)
        createChannel()
        startInForeground()
        registerReceiver(
            screenReceiver,
            IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_USER_PRESENT)
                addAction(Intent.ACTION_TIME_CHANGED)
                addAction(Intent.ACTION_TIMEZONE_CHANGED)
            },
        )
        GuardianRuntime.service = this
        tick()
        handler.postDelayed(tickRunnable, 1000)
    }

    /**
     * The UI calls startForegroundService() on every launch. Each such call obliges the
     * service to call startForeground() again, even if it is already running; skipping it
     * can throw ForegroundServiceDidNotStartInTimeException.
     */
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startInForeground()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        handler.removeCallbacks(tickRunnable)
        runCatching { unregisterReceiver(screenReceiver) }
        store.save(engine)
        overlay.hide()
        if (GuardianRuntime.service === this) GuardianRuntime.service = null
        super.onDestroy()
    }

    // ---- commands (main thread) ----

    internal fun setAllowanceMinutes(minutes: Int) {
        store.allowanceMinutes = minutes
        val r = engine.setAllowanceMinutes(minutes) // first call applies now; later ones only change tomorrow
        afterChange(r.effects, force = true)
    }

    internal fun setMaxDailyRewards(cap: Int) {
        val r = engine.setMaxDailyRewards(cap)
        afterChange(r.effects, force = true)
    }

    internal fun startActivity(activityId: String, choice: RecoveryChoice): Int =
        engine.startActivity(activityId, choice, sample()).also { store.save(engine) }

    internal fun claimReward(activityId: String, interactions: Int): ClaimResult {
        val r = engine.claimReward(activityId, sample(), interactions)
        afterChange(r.effects, force = true)
        return r
    }

    // ---- internals ----

    private fun sample() = ClockSample(
        wallMs = System.currentTimeMillis(),
        monotonicMs = SystemClock.elapsedRealtime(),
        bootId = runCatching { Settings.Global.getInt(contentResolver, Settings.Global.BOOT_COUNT).toString() }.getOrNull(),
    )

    private fun tick() {
        val s = sample()
        if (!power.isInteractive) {
            // Screen off: charge nothing; the screen-on receiver re-baselines.
            engine.rebaseClock(s)
            return
        }
        val r = engine.tick(s)
        afterChange(r.effects, force = false)
    }

    private fun afterChange(effects: List<EffectType>, force: Boolean) {
        val state = engine.state
        var overlayMissing = false
        if (state.status == TimerStatus.LOCKED) {
            if (!overlay.isShowing) overlayMissing = !overlay.show() else overlay.refreshContentIfHookChanged()
        } else if (overlay.isShowing) {
            overlay.hide()
        }

        GuardianRuntime.publish(
            TimerSnapshot(
                state, TimerStateMachine.formatRemaining(state.remainingSeconds), effects, engine.tamperCount, overlayMissing,
                engine.isAllowanceConfigured, engine.pendingMaxDailyRewards,
            ),
        )

        ticks++
        if (force || effects.isNotEmpty() || ticks % 5 == 0) store.save(engine)

        val minute = Math.ceil(state.remainingSeconds / 60.0).toInt()
        if (state.status != lastStatus || minute != lastNotifiedMinute) {
            lastStatus = state.status
            lastNotifiedMinute = minute
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification(state, overlayMissing))
        }
    }

    private fun createChannel() {
        val channel = NotificationChannel(CHANNEL_ID, "Screentime timer", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun startInForeground() {
        val n = buildNotification(engine.state, false)
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, n)
        }
    }

    private fun buildNotification(state: TimerState, overlayMissing: Boolean): Notification {
        val text = when {
            overlayMissing -> "Allow \"Display over other apps\" so the lock screen can appear."
            state.status == TimerStatus.LOCKED -> "Time's up. Complete a recovery activity to continue."
            else -> "${TimerStateMachine.formatRemaining(state.remainingSeconds)} left today"
        }
        val builder = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Screentime Guardian")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            builder.setContentIntent(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE))
        }
        return builder.build()
    }

    companion object {
        private const val CHANNEL_ID = "guardian_timer"
        private const val NOTIFICATION_ID = 1001

        fun start(context: Context) {
            context.startForegroundService(Intent(context, TimerForegroundService::class.java))
        }
    }
}
