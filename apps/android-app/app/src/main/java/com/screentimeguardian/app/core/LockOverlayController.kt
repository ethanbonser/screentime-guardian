package com.screentimeguardian.app.core

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeViewModelStoreOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner

/**
 * Full-screen blurred lock overlay drawn over every app (TYPE_APPLICATION_OVERLAY).
 *
 * - Android 12+ (API 31): real background blur via FLAG_BLUR_BEHIND / blurBehindRadius,
 *   when the device allows cross-window blur.
 * - Older versions / blur disabled (battery saver, low-end): opaque dark scrim fallback.
 *
 * The recovery UI is a Compose view supplied by the UI layer through
 * [GuardianUiHooks.overlayContentFactory], read each time the overlay is shown.
 * Compose needs lifecycle/saved-state owners on the root view, which a
 * WindowManager window does not have, so this class provides them.
 * If the hook is not set yet (e.g. after a reboot, before the app UI ever ran)
 * a plain message with an "Open app" button is shown, and the content is swapped
 * as soon as the hook appears ([refreshContentIfHookChanged]).
 */
class LockOverlayController(private val context: Context) {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private var root: FrameLayout? = null
    private var owner: OverlayLifecycleOwner? = null
    private var shownWith: ((Context) -> View)? = null

    val isShowing: Boolean get() = root != null

    /** @return false if the overlay permission is missing (nothing shown). */
    fun show(): Boolean {
        if (root != null) return true
        if (!OverlayPermission.isGranted(context)) return false

        val blurAvailable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && windowManager.isCrossWindowBlurEnabled

        val params = WindowManager.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            if (blurAvailable) {
                flags = flags or WindowManager.LayoutParams.FLAG_BLUR_BEHIND
                blurBehindRadius = BLUR_RADIUS_PX
            }
        }

        val lifecycleOwner = OverlayLifecycleOwner()
        val factory = GuardianUiHooks.overlayContentFactory
        val frame = FrameLayout(context).apply {
            setBackgroundColor(if (blurAvailable) Color.argb(110, 16, 24, 32) else Color.argb(235, 16, 24, 32))
            isClickable = true // swallow touches
            isFocusable = true
            // Required by ComposeView when it is not inside an Activity.
            setViewTreeLifecycleOwner(lifecycleOwner)
            setViewTreeSavedStateRegistryOwner(lifecycleOwner)
            setViewTreeViewModelStoreOwner(lifecycleOwner)
            addView(
                runCatching { factory?.invoke(context) }.getOrNull() ?: defaultContent(),
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
            )
        }
        windowManager.addView(frame, params)
        lifecycleOwner.resume()
        root = frame
        owner = lifecycleOwner
        shownWith = factory
        return true
    }

    fun hide() {
        val view = root ?: return
        root = null
        runCatching { windowManager.removeView(view) }
        owner?.destroy()
        owner = null
        shownWith = null
    }

    /** If the UI hook was installed after the overlay appeared, rebuild it with the real recovery UI. */
    fun refreshContentIfHookChanged() {
        if (root != null && GuardianUiHooks.overlayContentFactory !== shownWith) {
            hide()
            show()
        }
    }

    private fun defaultContent(): View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(48, 48, 48, 48)
        addView(
            TextView(context).apply {
                text = "Time's up.\nOpen Screentime Guardian to choose a recovery activity."
                setTextColor(Color.WHITE)
                textSize = 22f
                gravity = Gravity.CENTER
            },
        )
        addView(
            Button(context).apply {
                text = "Open Screentime Guardian"
                setOnClickListener {
                    context.packageManager.getLaunchIntentForPackage(context.packageName)
                        ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        ?.let(context::startActivity)
                }
            },
        )
    }

    /** Minimal owner so a ComposeView can live in a WindowManager window. Main thread only. */
    private class OverlayLifecycleOwner : LifecycleOwner, SavedStateRegistryOwner, ViewModelStoreOwner {
        private val registry = LifecycleRegistry(this)
        private val savedState = SavedStateRegistryController.create(this)
        private val store = ViewModelStore()

        init {
            savedState.performAttach()
            savedState.performRestore(null)
            registry.currentState = Lifecycle.State.CREATED
        }

        override val lifecycle: Lifecycle get() = registry
        override val savedStateRegistry: SavedStateRegistry get() = savedState.savedStateRegistry
        override val viewModelStore: ViewModelStore get() = store

        fun resume() {
            registry.currentState = Lifecycle.State.RESUMED
        }

        fun destroy() {
            registry.currentState = Lifecycle.State.DESTROYED
            store.clear()
        }
    }

    private companion object {
        const val BLUR_RADIUS_PX = 80
    }
}
