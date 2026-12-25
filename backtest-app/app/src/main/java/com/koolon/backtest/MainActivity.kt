package com.koolon.backtest

import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsetsController
import android.webkit.JavascriptInterface
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject

/** WebView에 index.html을 띄우고, /api/prices 요청을 가로채 Yahoo Finance에서 직접 가져온다. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    @Volatile private var closed = false // 화면이 닫힌 뒤 늦게 온 브리지 호출을 막는다
    private var askedWithRationale = false
    private var askedAt = 0L

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.setBackgroundColor(getColor(R.color.app_bg)) // 첫 화면 전 흰색 깜빡임 방지
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true // localStorage: 설정 유지
        // 계산 중 백그라운드 유지: JS에서 AndroidApp.keepAlive(true/false)
        web.addJavascriptInterface(object {
            @JavascriptInterface
            fun keepAlive(on: Boolean) {
                onUi { KeepAliveService.set(this@MainActivity, on) }
            }
            /** 매일 종가 신호 알림 설정(JSON). 켜져 있으면 다음 평일 미국장 마감 후로 예약. */
            @JavascriptInterface
            fun setAlert(json: String): String = try {
                val o = JSONObject(json)
                val p = getSharedPreferences(AlertJob.PREF, android.content.Context.MODE_PRIVATE)
                // paused: 사용자는 알림을 켰지만 켜진 규칙이 없어 웹이 on:false 로 멈춘 상태
                val wasOn = AlertJob.cfg(this@MainActivity)?.let { it.optBoolean("on") || it.optBoolean("paused") } == true
                val same = p.getString("cfg", null) == json && p.getLong("next", 0) > System.currentTimeMillis()
                p.edit().putString("cfg", json).apply()
                // 사용자가 알림을 켤 때만 권한을 묻는다(멈췄다가 다시 알릴 때는 묻지 않음)
                if (!wasOn && (o.optBoolean("on") || o.optBoolean("paused"))) onUi { if (canAskNotif()) askNotif(REQ_NOTIF) }
                if (o.optBoolean("on")) {
                    if (!same) AlertScheduler.schedule(this@MainActivity, AlertScheduler.nextTrigger(System.currentTimeMillis()))
                    val t = java.time.Instant.ofEpochMilli(p.getLong("next", 0)).atZone(AlertJob.ET)
                    "알림 켜짐 — 다음: ${nextText(t)}"
                } else { AlertScheduler.cancel(this@MainActivity); "알림 꺼짐" }
            } catch (e: Exception) { "오류: ${e.message}" }

            @JavascriptInterface
            fun checkUpdate() { onUi { Updater.check(this@MainActivity, true) } }

            @JavascriptInterface
            fun appVersion(): String = try { "build ${Updater.current(this@MainActivity)}" } catch (e: Exception) { "" }

            @JavascriptInterface
            fun testAlert() {
                Thread {
                    val r = try { AlertJob.run(this@MainActivity, true) } catch (e: Exception) { AlertJob.R.ERROR }
                    if (r != AlertJob.R.DONE) onUi {
                        Toast.makeText(this@MainActivity, "테스트 알림을 만들지 못했습니다. 인터넷 연결과 종목 코드를 확인하세요", Toast.LENGTH_LONG).show()
                    }
                }.start()
            }

            /** 신호 알림이 실제로 표시되는 상태인지: "on" / "off". */
            @JavascriptInterface
            fun notifState(): String = if (notifOn()) "on" else "off"

            /** 알림 권한을 묻는다. 물을 수 없으면 앱 알림 설정 화면을 연다. */
            @JavascriptInterface
            fun openNotif() { onUi { if (canAskNotif()) askNotif(REQ_NOTIF_OR_SETTINGS) else openNotifSettings() } }
        }, "AndroidApp")
        if (AlertJob.cfg(this)?.optBoolean("on") == true && canAskNotif()) askNotif(REQ_NOTIF)
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                val u = r.url
                if (u.host != HOST) return null
                if (u.path == "/api/prices") {
                    val sym = u.getQueryParameter("symbol")?.trim()?.uppercase() ?: ""
                    val (code, body, kind) = try {
                        require(sym.isNotEmpty()) { "종목이 비었습니다" }
                        require(SYMBOL_OK.matches(sym)) { "종목 코드가 올바르지 않습니다" }
                        val (b, k) = Yahoo.prices(sym, u.getQueryParameter("start")!!, u.getQueryParameter("end")!!)
                        Triple(200, b, k)
                    } catch (e: Exception) {
                        Triple(502, JSONObject().put("error", "${sym.removePrefix("TR:")}: ${e.message}").toString(), "")
                    }
                    return json(code, body, kind)
                }
                if (u.path == "/favicon.ico") return json(404, "")
                val name = if (u.path == "/" || u.path.isNullOrEmpty()) "index_20261030.html" else u.path!!.trimStart('/')
                return try {
                    val mime = if (name.endsWith(".js")) "application/javascript" else if (name.endsWith(".json")) "application/json" else "text/html"
                    WebResourceResponse(mime, "utf-8", assets.open(name))
                } catch (e: Exception) { json(404, "") }
            }
        }
        setContentView(web)
        web.loadUrl("https://$HOST/")
        Updater.check(this, false) // 실행할 때마다 새 버전 확인
    }

    /** uiMode 를 직접 처리하므로 시스템 테마가 바뀌면 색을 다시 입힌다. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        setTheme(R.style.AppTheme)
        if (Build.VERSION.SDK_INT >= 29) theme.rebase()
        theme.applyStyle(R.style.AppTheme, true) // 같은 테마 id 는 setTheme 만으로 다시 읽지 않는다
        val bg = getColor(R.color.app_bg)
        val light = (newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES
        window.setBackgroundDrawableResource(R.color.app_bg)
        window.statusBarColor = bg
        window.navigationBarColor = bg
        setLightBars(light)
        web.setBackgroundColor(bg)
    }

    @Suppress("DEPRECATION")
    private fun setLightBars(light: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) {
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (light) mask else 0, mask)
        } else {
            val mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
                (if (Build.VERSION.SDK_INT >= 27) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0)
            val v = window.decorView
            v.systemUiVisibility = if (light) v.systemUiVisibility or mask else v.systemUiVisibility and mask.inv()
        }
    }

    override fun onDestroy() {
        closed = true
        KeepAliveService.set(this, false)
        if (::web.isInitialized) {
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }

    /** 화면이 살아 있을 때만 화면 스레드에서 실행한다. */
    private fun onUi(f: () -> Unit) = runOnUiThread { if (!closed && !isFinishing && !isDestroyed) f() }

    private fun notifOn(): Boolean {
        val nm = getSystemService(NotificationManager::class.java)
        if (!nm.areNotificationsEnabled()) return false
        val ch = nm.getNotificationChannel("signal") ?: return true // 첫 알림 전에는 채널이 없다
        return ch.importance != NotificationManager.IMPORTANCE_NONE
    }

    private fun canAskNotif() = Build.VERSION.SDK_INT >= 33 &&
        checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    private fun askNotif(code: Int) {
        if (Build.VERSION.SDK_INT < 33) return
        askedAt = SystemClock.elapsedRealtime()
        askedWithRationale = shouldShowRequestPermissionRationale(android.Manifest.permission.POST_NOTIFICATIONS)
        requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), code)
    }

    private fun openNotifSettings() {
        try {
            startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
        } catch (e: Exception) {
            try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) } catch (e: Exception) { }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (closed || grantResults.isEmpty()) return // 빈 결과: 다른 요청과 겹쳐 취소됨
        if (requestCode == REQ_NOTIF_OR_SETTINGS && grantResults[0] != PackageManager.PERMISSION_GRANTED &&
            Build.VERSION.SDK_INT >= 33 && !askedWithRationale && SystemClock.elapsedRealtime() - askedAt < AUTO_DENY_MS &&
            !shouldShowRequestPermissionRationale(android.Manifest.permission.POST_NOTIFICATIONS)) {
            openNotifSettings() // 이미 여러 번 거부해 시스템이 창 없이 바로 거부한 경우. 사용자가 창을 보고 닫았으면 열지 않는다
            return
        }
        // 권한 창은 화면을 가리지 않아 웹이 돌아온 것을 모른다. 웹이 상태를 다시 읽게 알린다.
        web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }

    private fun json(code: Int, body: String, kind: String = "") =
        WebResourceResponse("application/json", "utf-8", code, if (code == 200) "OK" else "Error",
            mapOf("Access-Control-Allow-Origin" to "*", "X-Price-Type" to kind), body.byteInputStream())

    companion object {
        const val HOST = "app.local"
        private const val REQ_NOTIF = 1
        private const val REQ_NOTIF_OR_SETTINGS = 2
        private const val AUTO_DENY_MS = 1000L // 이보다 빨리 온 거부는 창 없이 난 것으로 본다
        private const val DOW = "월화수목금토일"

        /** 다음 알림 시각: "12/29(화) 오전 6:20 (미국 동부 12/28 16:20)". 한국시간 모양은 웹 kst() 와 같다. */
        internal fun nextText(et: java.time.ZonedDateTime): String {
            val k = et.withZoneSameInstant(java.time.ZoneId.of("Asia/Seoul"))
            val mm = { v: Int -> v.toString().padStart(2, '0') }
            val h12 = if (k.hour % 12 == 0) 12 else k.hour % 12
            return "${k.monthValue}/${k.dayOfMonth}(${DOW[k.dayOfWeek.value - 1]}) ${if (k.hour < 12) "오전" else "오후"} $h12:${mm(k.minute)}" +
                " (미국 동부 ${et.monthValue}/${et.dayOfMonth} ${mm(et.hour)}:${mm(et.minute)})"
        }
        private val SYMBOL_OK = Regex("^(TR:)?[A-Z0-9.^=\\-]{1,15}$")
    }
}
