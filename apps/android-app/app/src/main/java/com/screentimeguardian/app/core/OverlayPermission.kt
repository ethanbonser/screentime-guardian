package com.screentimeguardian.app.core

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings

/** "Display over other apps" (SYSTEM_ALERT_WINDOW) helpers. The user must grant it in Settings. */
object OverlayPermission {
    fun isGranted(context: Context): Boolean = Settings.canDrawOverlays(context)

    /** Intent that opens this app's overlay-permission screen. Launch from an Activity or with NEW_TASK. */
    fun requestIntent(context: Context): Intent =
        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}
