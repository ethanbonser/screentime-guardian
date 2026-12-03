package com.screentimeguardian.app.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.screentimeguardian.app.core.GuardianConstants
import com.screentimeguardian.app.core.GuardianRuntime
import com.screentimeguardian.app.core.OverlayPermission
import com.screentimeguardian.app.core.RecommendationEngine
import com.screentimeguardian.app.core.ScreentimeRecommendation
import com.screentimeguardian.app.core.TimerForegroundService
import com.screentimeguardian.app.core.TimerStatus

/**
 * Main entry activity declared in AndroidManifest.xml (.ui.MainActivity).
 * Starts TimerForegroundService, requests notification/overlay permissions,
 * and observes GuardianRuntime.snapshot.
 */
class MainActivity : ComponentActivity() {
    private var overlayPermissionGranted by mutableStateOf(false)

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        TimerForegroundService.start(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        overlayPermissionGranted = OverlayPermission.isGranted(this)
        TimerForegroundService.start(this)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        setContent {
            GuardianTheme {
                GuardianAppRoot(
                    overlayPermissionGranted = overlayPermissionGranted,
                    onRequestOverlayPermission = {
                        startActivity(OverlayPermission.requestIntent(this))
                    },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        overlayPermissionGranted = OverlayPermission.isGranted(this)
    }
}

@Composable
private fun GuardianAppRoot(
    overlayPermissionGranted: Boolean,
    onRequestOverlayPermission: () -> Unit,
) {
    val context = LocalContext.current
    val snapshot by GuardianRuntime.snapshot.collectAsState()
    val state = snapshot?.state

    val initialCompleted = remember { OnboardingStorage.isCompleted(context) }
    var sleepInput by remember { mutableStateOf(OnboardingStorage.loadInput(context)) }
    var recommendation by remember {
        mutableStateOf<ScreentimeRecommendation?>(
            if (initialCompleted && sleepInput.birthDate.isNotBlank()) {
                runCatching { RecommendationEngine.recommend(sleepInput) }.getOrNull()
            } else {
                null
            },
        )
    }
    var showOnboarding by remember { mutableStateOf(!initialCompleted) }
    var selectedAllowanceMinutes by remember {
        mutableIntStateOf(
            ((state?.dailyAllowanceSeconds ?: 0.0) / 60.0).toInt().takeIf { it > 0 }
                ?: recommendation?.recommendedMinutes
                ?: GuardianConstants.MIN_ALLOWED_MINUTES,
        )
    }
    var pendingOnboardingAllowanceMinutes by remember { mutableStateOf<Int?>(null) }
    var savedMediaUri by remember { mutableStateOf(OnboardingStorage.loadMediaUri(context)) }
    var showLockSheet by remember { mutableStateOf(false) }

    // Wait until TimerForegroundService has published a snapshot before sending onboarding allowance
    LaunchedEffect(snapshot != null, pendingOnboardingAllowanceMinutes) {
        val pending = pendingOnboardingAllowanceMinutes
        if (snapshot != null && pending != null) {
            GuardianRuntime.setAllowanceMinutes(pending)
            pendingOnboardingAllowanceMinutes = null
        }
    }

    val familyClipPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION,
                )
            }
            val mime = context.contentResolver.getType(uri)
            OnboardingStorage.saveMediaClip(context, uri.toString(), mime)
            savedMediaUri = uri.toString()
        }
    }

    val activeStatus = state?.status ?: TimerStatus.ALLOWED
    val activeDisplay = snapshot?.display ?: RecommendationEngine.formatMinutes(selectedAllowanceMinutes)
    val maxDailyRewards = state?.maxDailyRewards ?: GuardianConstants.DEFAULT_MAX_DAILY_REWARDS
    val allowanceConfigured = snapshot?.allowanceConfigured ?: false
    val pendingMaxDailyRewards = snapshot?.pendingMaxDailyRewards
    val overlayPermissionMissing = snapshot?.overlayPermissionMissing == true

    Scaffold(containerColor = GuardianColors.Background) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            AnalysisAndSettingsScreen(
                recommendation = recommendation,
                selectedAllowanceMinutes = ((state?.dailyAllowanceSeconds ?: 0.0) / 60.0).toInt().takeIf { it > 0 } ?: selectedAllowanceMinutes,
                allowanceConfigured = allowanceConfigured,
                rewardsClaimedToday = state?.rewardsClaimedToday ?: 0,
                maxDailyRewards = maxDailyRewards,
                pendingMaxDailyRewards = pendingMaxDailyRewards,
                overlayPermissionGranted = overlayPermissionGranted,
                overlayPermissionMissing = overlayPermissionMissing,
                savedMediaUri = savedMediaUri,
                onSelectPresetMinutes = { mins ->
                    selectedAllowanceMinutes = mins
                    if (snapshot != null) {
                        GuardianRuntime.setAllowanceMinutes(mins)
                    } else {
                        pendingOnboardingAllowanceMinutes = mins
                    }
                },
                onChangeMaxDailyRewards = { cap ->
                    GuardianRuntime.setMaxDailyRewards(cap)
                },
                onEditSleepAndAge = { showOnboarding = true },
                onRequestOverlayPermission = onRequestOverlayPermission,
                onPickFamilyClip = {
                    familyClipPicker.launch(arrayOf("audio/*", "video/*"))
                },
                onClearFamilyClip = {
                    OnboardingStorage.clearMediaClip(context)
                    savedMediaUri = null
                },
            )

            CornerTimerWidget(
                display = activeDisplay,
                status = activeStatus,
                onOpenLock = { showLockSheet = true },
            )

            if (showOnboarding) {
                SleepAgeOnboardingDialog(
                    initialInput = sleepInput,
                    onDismiss = { showOnboarding = false },
                    onCalculated = { input, rec ->
                        sleepInput = input
                        recommendation = rec
                        selectedAllowanceMinutes = rec.recommendedMinutes
                        OnboardingStorage.saveCompleted(context, input)
                        if (snapshot != null) {
                            GuardianRuntime.setAllowanceMinutes(rec.recommendedMinutes)
                        } else {
                            pendingOnboardingAllowanceMinutes = rec.recommendedMinutes
                        }
                        showOnboarding = false
                    },
                )
            }

            if (activeStatus == TimerStatus.LOCKED || showLockSheet) {
                BlurredLockOverlay(
                    rewardsClaimedToday = state?.rewardsClaimedToday ?: 0,
                    maxDailyRewards = maxDailyRewards,
                    onUnlocked = { showLockSheet = false },
                )
            }
        }
    }
}
