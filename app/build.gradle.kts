import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val webhookProperties = Properties().apply {
    val config = rootProject.file("webhook.properties")
    if (config.exists()) config.inputStream().use { load(it) }
}
val webhookUrl = webhookProperties.getProperty("SHEETS_WEBHOOK_URL", "").trim()
require(webhookUrl.isEmpty() || webhookUrl.matches(Regex("https://script[.]google[.]com/macros/s/[A-Za-z0-9_-]+/exec"))) {
    "Expected a Google Apps Script deployment URL in webhook.properties"
}

android {
    namespace = "com.example.voice_food_logger"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.example.voice_food_logger"
        minSdk = 36
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        resValue("string", "sheets_webhook_url", webhookUrl)

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    buildFeatures {
        compose = true
        resValues = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)

    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.google.ai.client)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
