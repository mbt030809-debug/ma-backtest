plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 웹 화면 파일은 backtest/ 한 곳에서만 관리하고, 빌드할 때 앱 assets 로 복사한다(이중 관리 방지).
abstract class CopyWebAssets : DefaultTask() {
    @get:InputFiles abstract val webFiles: ConfigurableFileCollection
    @get:OutputDirectory abstract val outDir: DirectoryProperty
    @TaskAction fun copy() {
        val d = outDir.get().asFile
        d.deleteRecursively(); d.mkdirs()
        webFiles.files.forEach { f ->
            if (!f.isFile) throw GradleException("웹 파일 없음: $f")
            f.copyTo(File(d, f.name), overwrite = true)
        }
    }
}
val webDir = rootProject.file("../backtest")
val copyWebAssets = tasks.register<CopyWebAssets>("copyWebAssets") {
    webFiles.from(listOf("engine_20261030.js", "index_20261030.html", "etf_universe_20261031.json").map { File(webDir, it) })
}

android {
    namespace = "com.koolon.backtest"
    compileSdk = 34
    signingConfigs {
        // 고정 키: 빌드마다 서명이 같아야 덮어쓰기 설치(업데이트)가 됨
        getByName("debug") {
            storeFile = file("backtest-debug.jks")
            storePassword = "backtest1234"
            keyAlias = "backtest"
            keyPassword = "backtest1234"
        }
    }
    defaultConfig {
        applicationId = "com.koolon.backtest"
        minSdk = 26
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

androidComponents {
    onVariants { v -> v.sources.assets?.addGeneratedSourceDirectory(copyWebAssets, CopyWebAssets::outDir) }
}
