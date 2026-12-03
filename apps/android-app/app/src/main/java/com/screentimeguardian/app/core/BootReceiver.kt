package com.screentimeguardian.app.core

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Restarts the timer service after reboot or app update. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> TimerForegroundService.start(context)
        }
    }
}
