package com.screentimeguardian.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.screentimeguardian.app.core.TimerStatus
import kotlin.math.roundToInt

enum class WidgetCorner(val label: String) {
    TOP_LEFT("TL"),
    TOP_RIGHT("TR"),
    BOTTOM_LEFT("BL"),
    BOTTOM_RIGHT("BR"),
}

/**
 * Draggable, scalable HH:MM:SS corner timer badge in Jetpack Compose.
 * Snaps to the nearest corner when released and shows distinct allowed/warning/locked colors.
 */
@Composable
fun CornerTimerWidget(
    display: String,
    status: TimerStatus,
    modifier: Modifier = Modifier,
    onOpenLock: () -> Unit = {},
) {
    var corner by remember { mutableStateOf(WidgetCorner.BOTTOM_RIGHT) }
    var scale by remember { mutableFloatStateOf(1f) }
    var dragOffsetX by remember { mutableFloatStateOf(0f) }
    var dragOffsetY by remember { mutableFloatStateOf(0f) }
    var isDragging by remember { mutableStateOf(false) }

    val statusColor = timerStatusColor(status)
    val statusLabel = when (status) {
        TimerStatus.ALLOWED -> "Allowed"
        TimerStatus.WARNING -> "Warning"
        TimerStatus.LOCKED -> "Locked"
    }

    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val density = LocalDensity.current
        val maxWidthPx = with(density) { maxWidth.toPx() }
        val maxHeightPx = with(density) { maxHeight.toPx() }

        val alignment = when (corner) {
            WidgetCorner.TOP_LEFT -> Alignment.TopStart
            WidgetCorner.TOP_RIGHT -> Alignment.TopEnd
            WidgetCorner.BOTTOM_LEFT -> Alignment.BottomStart
            WidgetCorner.BOTTOM_RIGHT -> Alignment.BottomEnd
        }

        Surface(
            modifier = Modifier
                .align(alignment)
                .padding(16.dp)
                .offset { IntOffset(dragOffsetX.roundToInt(), dragOffsetY.roundToInt()) }
                .graphicsLayer(scaleX = scale, scaleY = scale)
                .pointerInput(corner) {
                    detectDragGestures(
                        onDragStart = { isDragging = true },
                        onDragEnd = {
                            isDragging = false
                            val baseLeft = if (corner == WidgetCorner.TOP_LEFT || corner == WidgetCorner.BOTTOM_LEFT) 0f else maxWidthPx * 0.65f
                            val baseTop = if (corner == WidgetCorner.TOP_LEFT || corner == WidgetCorner.TOP_RIGHT) 0f else maxHeightPx * 0.75f
                            val centerX = baseLeft + dragOffsetX
                            val centerY = baseTop + dragOffsetY
                            val isTop = centerY < maxHeightPx / 2f
                            val isLeft = centerX < maxWidthPx / 2f
                            corner = when {
                                isTop && isLeft -> WidgetCorner.TOP_LEFT
                                isTop && !isLeft -> WidgetCorner.TOP_RIGHT
                                !isTop && isLeft -> WidgetCorner.BOTTOM_LEFT
                                else -> WidgetCorner.BOTTOM_RIGHT
                            }
                            dragOffsetX = 0f
                            dragOffsetY = 0f
                        },
                        onDragCancel = {
                            isDragging = false
                            dragOffsetX = 0f
                            dragOffsetY = 0f
                        },
                    ) { change, dragAmount ->
                        change.consume()
                        dragOffsetX += dragAmount.x
                        dragOffsetY += dragAmount.y
                    }
                },
            shape = RoundedCornerShape(16.dp),
            color = GuardianColors.Surface.copy(alpha = 0.94f),
            border = BorderStroke(2.dp, statusColor),
            shadowElevation = 10.dp,
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "$statusLabel · ${corner.label}",
                        style = MaterialTheme.typography.labelSmall,
                        color = statusColor,
                        fontWeight = FontWeight.Bold,
                    )
                    if (isDragging) {
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "Dragging",
                            style = MaterialTheme.typography.labelSmall,
                            color = GuardianColors.TextMuted,
                        )
                    }
                }

                Text(
                    text = display,
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.ExtraBold,
                    color = statusColor,
                )

                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    FilledTonalButton(
                        onClick = { scale = (scale - 0.15f).coerceAtLeast(0.6f) },
                    ) { Text("-") }

                    Text(
                        text = "${(scale * 100).roundToInt()}%",
                        style = MaterialTheme.typography.labelMedium,
                        color = GuardianColors.TextMuted,
                    )

                    FilledTonalButton(
                        onClick = { scale = (scale + 0.15f).coerceAtMost(2.0f) },
                    ) { Text("+") }

                    if (status == TimerStatus.LOCKED) {
                        FilledTonalButton(onClick = onOpenLock) {
                            Text("Unlock")
                        }
                    }
                }
            }
        }
    }
}
