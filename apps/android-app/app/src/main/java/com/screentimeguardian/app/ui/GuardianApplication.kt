package com.screentimeguardian.app.ui

import android.app.Application
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.ComposeView
import com.screentimeguardian.app.core.GuardianConstants
import com.screentimeguardian.app.core.GuardianRuntime
import com.screentimeguardian.app.core.GuardianUiHooks

/**
 * Registers the Compose lock overlay factory on app process startup so it is available
 * even when TimerForegroundService starts after boot without MainActivity.
 */
class GuardianApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        GuardianUiHooks.overlayContentFactory = { context ->
            ComposeView(context).apply {
                setContent {
                    GuardianTheme {
                        val snap by GuardianRuntime.snapshot.collectAsState()
                        val state = snap?.state
                        BlurredLockOverlay(
                            rewardsClaimedToday = state?.rewardsClaimedToday ?: 0,
                            maxDailyRewards = state?.maxDailyRewards ?: GuardianConstants.DEFAULT_MAX_DAILY_REWARDS,
                        )
                    }
                }
            }
        }
    }
}
