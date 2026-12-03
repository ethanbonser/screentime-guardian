package com.screentimeguardian.app.ui

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.screentimeguardian.app.core.GuardianConstants
import com.screentimeguardian.app.core.RecommendationEngine
import com.screentimeguardian.app.core.RecommendationInputException
import com.screentimeguardian.app.core.ScreentimeRecommendation
import com.screentimeguardian.app.core.Sex
import com.screentimeguardian.app.core.SleepAssessmentInput
import kotlin.math.roundToInt

private const val PREFS_NAME = "sg_onboarding"
private const val KEY_DONE = "completed"
private const val KEY_BIRTH = "birthDate"
private const val KEY_SEX = "sex"
private const val KEY_SLEEP = "avgSleepHours"
private const val KEY_CONS = "sleepConsistencyScore"
private const val KEY_FATIGUE = "daytimeFatigueLevel"
private const val KEY_MEDIA_URI = "familyMediaUri"
private const val KEY_MEDIA_MIME = "familyMediaMime"

object OnboardingStorage {
    fun isCompleted(context: Context): Boolean =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(KEY_DONE, false)

    fun loadInput(context: Context): SleepAssessmentInput {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return SleepAssessmentInput(
            birthDate = prefs.getString(KEY_BIRTH, "") ?: "",
            sex = Sex.fromWire(prefs.getString(KEY_SEX, Sex.UNSPECIFIED.wire) ?: Sex.UNSPECIFIED.wire),
            avgSleepHours = prefs.getFloat(KEY_SLEEP, 8.0f).toDouble(),
            sleepConsistencyScore = prefs.getFloat(KEY_CONS, 80.0f).toDouble(),
            daytimeFatigueLevel = prefs.getFloat(KEY_FATIGUE, 3.0f).toDouble(),
        )
    }

    fun saveCompleted(context: Context, input: SleepAssessmentInput) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_DONE, true)
            .putString(KEY_BIRTH, input.birthDate)
            .putString(KEY_SEX, input.sex.wire)
            .putFloat(KEY_SLEEP, input.avgSleepHours.toFloat())
            .putFloat(KEY_CONS, input.sleepConsistencyScore.toFloat())
            .putFloat(KEY_FATIGUE, input.daytimeFatigueLevel.toFloat())
            .apply()
    }

    fun loadMediaUri(context: Context): String? =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_MEDIA_URI, null)

    fun loadMediaMime(context: Context): String? =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_MEDIA_MIME, null)

    fun saveMediaClip(context: Context, uriString: String, mimeType: String?) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putString(KEY_MEDIA_URI, uriString)
            .putString(KEY_MEDIA_MIME, mimeType)
            .apply()
    }

    fun clearMediaClip(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .remove(KEY_MEDIA_URI)
            .remove(KEY_MEDIA_MIME)
            .apply()
    }
}

/**
 * Sleep & Age Onboarding Modal collecting MM/YYYY birth date, optional sex,
 * and sleep questions, calling core RecommendationEngine.recommend(...).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SleepAgeOnboardingDialog(
    initialInput: SleepAssessmentInput,
    onDismiss: () -> Unit,
    onCalculated: (SleepAssessmentInput, ScreentimeRecommendation) -> Unit,
) {
    var birthDate by remember { mutableStateOf(initialInput.birthDate) }
    var sex by remember { mutableStateOf(initialInput.sex) }
    var avgSleep by remember { mutableFloatStateOf(initialInput.avgSleepHours.toFloat()) }
    var consistency by remember { mutableFloatStateOf(initialInput.sleepConsistencyScore.toFloat()) }
    var fatigue by remember { mutableFloatStateOf(initialInput.daytimeFatigueLevel.toFloat()) }
    var errorText by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Sleep & Age Check-In", fontWeight = FontWeight.Bold) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                OutlinedTextField(
                    value = birthDate,
                    onValueChange = { birthDate = it },
                    label = { Text("Birth Date (MM/YYYY)") },
                    placeholder = { Text("MM/YYYY") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                Text("Sex (Optional)", style = MaterialTheme.typography.labelLarge)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Sex.entries.forEach { option ->
                        FilterChip(
                            selected = sex == option,
                            onClick = { sex = option },
                            label = { Text(option.wire.replaceFirstChar { it.uppercase() }) },
                        )
                    }
                }

                Text("Average Nightly Sleep: ${"%.1f".format(avgSleep)} hrs")
                Slider(
                    value = avgSleep,
                    onValueChange = { avgSleep = (it * 2f).roundToInt() / 2f },
                    valueRange = 3f..14f,
                )

                Text("Sleep Consistency: ${consistency.roundToInt()}/100")
                Slider(
                    value = consistency,
                    onValueChange = { consistency = it },
                    valueRange = 0f..100f,
                )

                Text("Daytime Fatigue: ${fatigue.roundToInt()}/10")
                Slider(
                    value = fatigue,
                    onValueChange = { fatigue = it },
                    valueRange = 0f..10f,
                )

                if (errorText != null) {
                    Text(
                        text = errorText!!,
                        color = GuardianColors.Locked,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val input = SleepAssessmentInput(
                        birthDate = birthDate,
                        sex = sex,
                        avgSleepHours = avgSleep.toDouble(),
                        sleepConsistencyScore = consistency.roundToInt().toDouble(),
                        daytimeFatigueLevel = fatigue.roundToInt().toDouble(),
                    )
                    try {
                        val rec = RecommendationEngine.recommend(input)
                        errorText = null
                        onCalculated(input, rec)
                    } catch (e: RecommendationInputException) {
                        errorText = e.message
                    }
                },
            ) {
                Text("Calculate Plan")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        },
    )
}

/**
 * Analysis & Settings Screen: displays calculated recommendations, preset buttons
 * starting at 10m up to recommended hours, and daily +30m reward cap settings.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AnalysisAndSettingsScreen(
    recommendation: ScreentimeRecommendation?,
    selectedAllowanceMinutes: Int,
    allowanceConfigured: Boolean,
    rewardsClaimedToday: Int,
    maxDailyRewards: Int,
    pendingMaxDailyRewards: Int?,
    overlayPermissionGranted: Boolean,
    overlayPermissionMissing: Boolean,
    savedMediaUri: String?,
    onSelectPresetMinutes: (Int) -> Unit,
    onChangeMaxDailyRewards: (Int) -> Unit,
    onEditSleepAndAge: () -> Unit,
    onRequestOverlayPermission: () -> Unit,
    onPickFamilyClip: () -> Unit,
    onClearFamilyClip: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Sleep & Screentime Analysis",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                )
                if (recommendation != null) {
                    Text(
                        text = "${recommendation.ageGroup.wire.uppercase()} · ${recommendation.ageYears} yrs",
                        style = MaterialTheme.typography.labelLarge,
                        color = GuardianColors.IndigoLight,
                    )
                }
            }
            OutlinedButton(onClick = onEditSleepAndAge) {
                Text(if (recommendation == null) "Complete Check-In" else "Edit Sleep & Age")
            }
        }

        if (!overlayPermissionGranted || overlayPermissionMissing) {
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = if (overlayPermissionMissing) {
                        GuardianColors.Locked.copy(alpha = 0.22f)
                    } else {
                        GuardianColors.Warning.copy(alpha = 0.16f)
                    },
                ),
                shape = RoundedCornerShape(16.dp),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = if (overlayPermissionMissing) {
                            "Lock Overlay Blocked — Permission Required"
                        } else {
                            "Enable \"Display Over Other Apps\""
                        },
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = if (overlayPermissionMissing) GuardianColors.Locked else GuardianColors.Warning,
                    )
                    Text(
                        text = "Screentime Guardian needs \"Display over other apps\" permission to show the blurred lock screen over other apps when time reaches 00:00:00.",
                        style = MaterialTheme.typography.bodySmall,
                        color = GuardianColors.TextPrimary,
                    )
                    Button(onClick = onRequestOverlayPermission) {
                        Text("Grant Overlay Permission")
                    }
                }
            }
        }

        if (recommendation == null) {
            Card(
                colors = CardDefaults.cardColors(containerColor = GuardianColors.Surface),
                shape = RoundedCornerShape(16.dp),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Complete the sleep & age check-in", fontWeight = FontWeight.Bold)
                    Text(
                        text = "Tap 'Complete Check-In' above to calculate your personalized screentime recommendation and daily presets.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = GuardianColors.TextMuted,
                    )
                }
            }
        } else {
            Card(
                colors = CardDefaults.cardColors(containerColor = GuardianColors.Surface),
                shape = RoundedCornerShape(16.dp),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Recommended Limit: ${RecommendationEngine.formatMinutes(recommendation.recommendedMinutes)} (${recommendation.recommendedHours}h)",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = recommendation.explanation,
                        style = MaterialTheme.typography.bodyMedium,
                        color = GuardianColors.TextMuted,
                    )
                    Text(
                        text = "Sleep target: ${recommendation.recommendedSleepMinHours}–${recommendation.recommendedSleepMaxHours}h/night",
                        style = MaterialTheme.typography.bodySmall,
                        color = GuardianColors.IndigoLight,
                    )
                }
            }

            Text(
                text = if (allowanceConfigured) {
                    "Daily Limit Presets (applies tomorrow — does not refill today)"
                } else {
                    "Daily Limit Presets (first setup applies immediately)"
                },
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                recommendation.presetsMinutes.forEach { mins ->
                    FilterChip(
                        selected = mins == selectedAllowanceMinutes,
                        onClick = { onSelectPresetMinutes(mins) },
                        label = { Text(RecommendationEngine.formatMinutes(mins)) },
                    )
                }
            }

            recommendation.factors.forEach { factor ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = GuardianColors.SurfaceVariant),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(factor.label, fontWeight = FontWeight.SemiBold)
                            Text("×${factor.multiplier}", color = GuardianColors.IndigoLight)
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = factor.detail,
                            style = MaterialTheme.typography.bodySmall,
                            color = GuardianColors.TextMuted,
                        )
                    }
                }
            }
        }

        Card(
            colors = CardDefaults.cardColors(containerColor = GuardianColors.Surface),
            shape = RoundedCornerShape(16.dp),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Daily +${GuardianConstants.REWARD_MINUTES_GRANT}m Reward Cap (0–10)",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = buildString {
                        append("Active cap: $maxDailyRewards · Claimed today: $rewardsClaimedToday / $maxDailyRewards.")
                        if (pendingMaxDailyRewards != null) {
                            append(" Cap rises to $pendingMaxDailyRewards tomorrow.")
                        } else {
                            append(" Lowering applies now; raising applies tomorrow.")
                        }
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = GuardianColors.TextMuted,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    (0..10).forEach { cap ->
                        FilterChip(
                            selected = maxDailyRewards == cap,
                            onClick = { onChangeMaxDailyRewards(cap) },
                            label = { Text("$cap") },
                        )
                    }
                }
            }
        }

        Card(
            colors = CardDefaults.cardColors(containerColor = GuardianColors.Surface),
            shape = RoundedCornerShape(16.dp),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Family / Friend Recovery Clip",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = if (savedMediaUri != null) {
                        "Saved clip ready for lock screen playback."
                    } else {
                        "No clip selected yet. Choose an audio or video clip here so it can play when locked."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = GuardianColors.TextMuted,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onPickFamilyClip) {
                        Text(if (savedMediaUri != null) "Change Clip" else "Choose Clip")
                    }
                    if (savedMediaUri != null) {
                        OutlinedButton(onClick = onClearFamilyClip) {
                            Text("Clear")
                        }
                    }
                }
            }
        }
    }
}
