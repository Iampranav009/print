plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.himmer.tv"
    compileSdk = 31
    buildToolsVersion = "36.1.0"

    defaultConfig {
        applicationId = "com.himmer.tv"
        minSdk = 26
        targetSdk = 30
        versionCode = 1
        versionName = "1.0.0" // sent as agentVersion; the server only accepts digits and dots
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation(project(":core"))
}
