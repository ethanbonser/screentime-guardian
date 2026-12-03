plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.screentimeguardian.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.screentimeguardian.app"
        minSdk = 26 // java.time without desugaring; TYPE_APPLICATION_OVERLAY
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }

    // Share the exact timer vectors the TypeScript tests use.
    sourceSets["test"].resources.srcDir("../../../packages/shared-core/tests/fixtures")
}

dependencies {
    // Jetpack Compose (UI layer, owned by the UI agent)
    val composeBom = platform("androidx.compose:compose-bom:2024.10.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.9.3")
    // Lifecycle/saved-state owners for the Compose view inside the WindowManager overlay
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.8.7")
    implementation("androidx.savedstate:savedstate-ktx:1.2.1")

    // StateFlow / SharedFlow bridge for Jetpack Compose
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.9.0")

    // Real org.json for JVM unit tests (android.jar's copy is a stub there).
    testImplementation("org.json:json:20240303")
    testImplementation("junit:junit:4.13.2")
}
