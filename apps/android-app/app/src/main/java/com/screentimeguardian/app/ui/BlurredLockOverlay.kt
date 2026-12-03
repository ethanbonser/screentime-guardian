package com.screentimeguardian.app.ui

import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.screentimeguardian.app.core.ClaimResult
import com.screentimeguardian.app.core.GuardianConstants
import com.screentimeguardian.app.core.GuardianRuntime
import com.screentimeguardian.app.core.RecoveryChoice
import kotlinx.coroutines.delay

private data class RecoveryOptionUi(
    val choice: RecoveryChoice,
    val title: String,
    val description: String,
    val defaultMinSeconds: Int,
    val minInteractions: Int = 0,
)

private val RECOVERY_OPTIONS = listOf(
    RecoveryOptionUi(RecoveryChoice.CHORE, "Common Chore", "Tidy your desk, wash dishes, or fold laundry.", 300),
    RecoveryOptionUi(RecoveryChoice.ACTIVITY, "Common Activity", "Stretch, take a walk, hydrate, or read.", 300),
    RecoveryOptionUi(RecoveryChoice.BREAK, "Recommended Break", "Step away from screens and rest your eyes.", 180),
    RecoveryOptionUi(RecoveryChoice.MEDIA_MESSAGE, "Family / Friend Media", "Play your saved parent, relative, or friend audio/video clip.", 60),
    RecoveryOptionUi(RecoveryChoice.BRAIN_GAME, "Working Memory Game", "Complete 5+ memory interactions and 90s of focus.", 90, minInteractions = 5),
)

/**
 * Full-screen blurred lockout overlay & 5-choice Recovery Hub in Jetpack Compose.
 * Safe to host inside TimerForegroundService's WindowManager overlay (no ActivityResultRegistryOwner).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BlurredLockOverlay(
    rewardsClaimedToday: Int,
    maxDailyRewards: Int,
    onUnlocked: () -> Unit = {},
) {
    val context = LocalContext.current
    val savedMediaUri = remember { OnboardingStorage.loadMediaUri(context) }
    val savedMediaMime = remember { OnboardingStorage.loadMediaMime(context) }

    var activeOption by remember { mutableStateOf<RecoveryOptionUi?>(null) }
    var activeId by remember { mutableStateOf("") }
    var minDurationSec by remember { mutableIntStateOf(0) }
    var startedElapsedMs by remember { mutableLongStateOf(0L) }
    var elapsedSec by remember { mutableIntStateOf(0) }
    var interactions by remember { mutableIntStateOf(0) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(activeOption, startedElapsedMs) {
        while (activeOption != null) {
            elapsedSec = ((SystemClock.elapsedRealtime() - startedElapsedMs) / 1000L).toInt().coerceAtLeast(0)
            delay(500)
        }
    }

    val capReached = rewardsClaimedToday >= maxDailyRewards
    val blurModifier = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Modifier.blur(18.dp)
    } else {
        Modifier
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .then(blurModifier)
                .background(GuardianColors.Background.copy(alpha = 0.86f)),
        )

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Card(
                colors = CardDefaults.cardColors(containerColor = GuardianColors.Locked.copy(alpha = 0.2f)),
                shape = RoundedCornerShape(16.dp),
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text(
                        text = "00:00:00 · Screen Locked",
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.ExtraBold,
                        color = GuardianColors.Locked,
                    )
                    Text(
                        text = "Complete a recovery activity to unlock +${GuardianConstants.REWARD_MINUTES_GRANT}m ($rewardsClaimedToday/$maxDailyRewards used today).",
                        style = MaterialTheme.typography.bodyMedium,
                        color = GuardianColors.TextPrimary,
                    )
                }
            }

            if (errorMessage != null) {
                Text(
                    text = errorMessage!!,
                    color = GuardianColors.Locked,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }

            RECOVERY_OPTIONS.forEach { option ->
                val missingMedia = option.choice == RecoveryChoice.MEDIA_MESSAGE && savedMediaUri == null
                val enabled = !capReached && !missingMedia

                Card(
                    onClick = {
                        if (enabled) {
                            val id = "android-${SystemClock.elapsedRealtime()}"
                            val coreMin = GuardianRuntime.startActivity(id, option.choice) ?: option.defaultMinSeconds
                            startedElapsedMs = SystemClock.elapsedRealtime()
                            activeOption = option
                            activeId = id
                            minDurationSec = coreMin
                            elapsedSec = 0
                            interactions = 0
                            errorMessage = null
                        }
                    },
                    enabled = enabled,
                    colors = CardDefaults.cardColors(
                        containerColor = if (enabled) GuardianColors.Surface else GuardianColors.Surface.copy(alpha = 0.5f),
                    ),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(option.title, fontWeight = FontWeight.Bold, color = GuardianColors.TextPrimary)
                        Text(
                            text = if (missingMedia) {
                                "Add a clip in Settings"
                            } else {
                                "Min ${option.defaultMinSeconds}s" + if (option.minInteractions > 0) " · ${option.minInteractions}+ interactions" else ""
                            },
                            style = MaterialTheme.typography.labelMedium,
                            color = if (missingMedia) GuardianColors.Warning else GuardianColors.IndigoLight,
                        )
                        Text(option.description, style = MaterialTheme.typography.bodySmall, color = GuardianColors.TextMuted)
                    }
                }
            }

            val current = activeOption
            if (current != null) {
                val required = minDurationSec + 1
                val remaining = (required - elapsedSec).coerceAtLeast(0)
                val progress = if (required > 0) (elapsedSec.toFloat() / required).coerceIn(0f, 1f) else 1f
                val interactionsOk = interactions >= current.minInteractions
                val ready = remaining == 0 && interactionsOk && !capReached

                Card(
                    colors = CardDefaults.cardColors(containerColor = GuardianColors.SurfaceVariant),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Active: ${current.title}", fontWeight = FontWeight.Bold)
                        Text(
                            text = if (ready) {
                                "Lockout complete! You can now claim +${GuardianConstants.REWARD_MINUTES_GRANT}m."
                            } else {
                                "Rushing/skipping blocked: ${remaining}s remaining" +
                                    if (current.minInteractions > 0) " · $interactions/${current.minInteractions} memory moves" else ""
                            },
                            color = if (ready) GuardianColors.Allowed else GuardianColors.Warning,
                            style = MaterialTheme.typography.bodySmall,
                        )

                        LinearProgressIndicator(
                            progress = { progress },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(10.dp),
                            color = if (ready) GuardianColors.Allowed else GuardianColors.Warning,
                        )

                        if (current.choice == RecoveryChoice.MEDIA_MESSAGE && savedMediaUri != null) {
                            SavedMediaPlayer(
                                uriString = savedMediaUri,
                                mimeType = savedMediaMime,
                            )
                        }

                        if (current.choice == RecoveryChoice.BRAIN_GAME) {
                            Text("Working Memory Interactions: $interactions / ${current.minInteractions}")
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                repeat(8) { idx ->
                                    OutlinedButton(onClick = { interactions += 1 }) {
                                        Text("Tile ${idx + 1}")
                                    }
                                }
                            }
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.End,
                        ) {
                            Button(
                                enabled = ready,
                                colors = ButtonDefaults.buttonColors(containerColor = GuardianColors.Allowed),
                                onClick = {
                                    when (val result = GuardianRuntime.claimReward(activeId, interactions)) {
                                        is ClaimResult.Granted -> {
                                            activeOption = null
                                            onUnlocked()
                                        }
                                        is ClaimResult.Rejected -> {
                                            errorMessage = result.reason
                                            activeOption = null
                                        }
                                        null -> {
                                            errorMessage = "Timer service is not running."
                                        }
                                    }
                                },
                            ) {
                                Text("Claim +${GuardianConstants.REWARD_MINUTES_GRANT}m")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SavedMediaPlayer(
    uriString: String,
    mimeType: String?,
) {
    val context = LocalContext.current
    val parsedUri = remember(uriString) { Uri.parse(uriString) }
    val isVideo = mimeType?.startsWith("video/") == true

    if (isVideo) {
        AndroidView(
            modifier = Modifier
                .fillMaxWidth()
                .height(200.dp),
            factory = { ctx ->
                VideoView(ctx).apply {
                    val controller = MediaController(ctx)
                    controller.setAnchorView(this)
                    setMediaController(controller)
                    setVideoURI(parsedUri)
                    setOnPreparedListener { it.start() }
                }
            },
        )
    } else {
        var isPlaying by remember { mutableStateOf(false) }
        var playerError by remember { mutableStateOf<String?>(null) }
        val mediaPlayer = remember(uriString) {
            runCatching {
                MediaPlayer().apply {
                    setDataSource(context, parsedUri)
                    prepare()
                }
            }.onFailure {
                playerError = "Could not load saved audio clip."
            }.getOrNull()
        }

        DisposableEffect(mediaPlayer) {
            onDispose {
                mediaPlayer?.runCatching { release() }
            }
        }

        if (playerError != null) {
            Text(playerError!!, color = GuardianColors.Locked, style = MaterialTheme.typography.bodySmall)
        } else if (mediaPlayer != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        if (mediaPlayer.isPlaying) {
                            mediaPlayer.pause()
                            isPlaying = false
                        } else {
                            mediaPlayer.start()
                            isPlaying = true
                        }
                    },
                ) {
                    Text(if (isPlaying) "Pause Audio" else "Play Family Clip")
                }
            }
        }
    }
}
