package com.screentimeguardian.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.screentimeguardian.app.core.TimerStatus

object GuardianColors {
    val Background = Color(0xFF070B14)
    val Surface = Color(0xFF0F172A)
    val SurfaceVariant = Color(0xFF1E293B)
    val Indigo = Color(0xFF6366F1)
    val IndigoLight = Color(0xFF818CF8)

    val Allowed = Color(0xFF10B981)
    val Warning = Color(0xFFF59E0B)
    val Locked = Color(0xFFEF4444)

    val TextPrimary = Color(0xFFF8FAFC)
    val TextMuted = Color(0xFF94A3B8)
}

fun timerStatusColor(status: TimerStatus): Color = when (status) {
    TimerStatus.ALLOWED -> GuardianColors.Allowed
    TimerStatus.WARNING -> GuardianColors.Warning
    TimerStatus.LOCKED -> GuardianColors.Locked
}

private val GuardianDarkScheme = darkColorScheme(
    primary = GuardianColors.Indigo,
    onPrimary = Color.White,
    secondary = GuardianColors.Allowed,
    background = GuardianColors.Background,
    surface = GuardianColors.Surface,
    surfaceVariant = GuardianColors.SurfaceVariant,
    onBackground = GuardianColors.TextPrimary,
    onSurface = GuardianColors.TextPrimary,
    error = GuardianColors.Locked,
)

@Composable
fun GuardianTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = GuardianDarkScheme,
        content = content,
    )
}
