package com.screentimeguardian.app.core

import android.content.Context
import android.view.View

/**
 * Extension points the UI layer (ui/ package) fills in at app start, so core/
 * never depends on UI code. Set from Application.onCreate().
 */
object GuardianUiHooks {
    /** Builds the recovery-choice screen shown inside the blurred lock overlay. */
    @Volatile
    var overlayContentFactory: ((Context) -> View)? = null
}
