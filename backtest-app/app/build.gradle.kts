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

// 배포 서명키: 저장소에는 두지 않고 GitHub Secrets → 환경변수로만 받는다.
val ksPath: String? = System.getenv("BT_KEYSTORE")
val hasReleaseKey = !ksPath.isNullOrBlank() && File(ksPath).isFile

android {
    namespace = "com.koolon.backtest"
    compileSdk = 34
    signingConfigs {
        if (hasReleaseKey) create("release") {
            storeFile = File(ksPath!!)
            storePassword = System.getenv("BT_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("BT_KEY_ALIAS")?.takeIf { it.isNotBlank() } ?: "backtest"
            // PKCS12 키스토어는 키 암호 = 저장소 암호
            keyPassword = System.getenv("BT_KEY_PASSWORD")?.takeIf { it.isNotBlank() } ?: System.getenv("BT_KEYSTORE_PASSWORD")
        }
    }
    defaultConfig {
        applicationId = "com.koolon.backtest"
        minSdk = 26
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0"
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            // 키가 없으면 서명 없는 release 를 만든다(설치·배포 불가, 빌드 검사용)
            if (hasReleaseKey) signingConfig = signingConfigs.getByName("release")
        }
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
