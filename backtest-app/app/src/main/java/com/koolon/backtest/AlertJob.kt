package com.koolon.backtest

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlin.math.max

/** 미국장 마감 후 종가 기준으로 이평선 돌파/이탈 신호를 계산해 알림을 띄운다 (엔진과 같은 규칙). */
object AlertJob {
    const val PREF = "alert"
    val ET: ZoneId = AlertRules.ET
    enum class R { DONE, RETRY, ERROR }

    fun cfg(ctx: Context): JSONObject? =
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString("cfg", null)?.let {
            try { JSONObject(it) } catch (e: Exception) { null }
        }

    private fun optFiniteDouble(o: JSONObject, key: String, defaultValue: Double): Double {
        if (!o.has(key)) return defaultValue
        val v = o.optDouble(key, Double.NaN)
        return if (v.isFinite()) v else Double.NaN
    }

    private fun parseRules(arr: JSONArray): List<AlertRules.Rule> {
        val list = ArrayList<AlertRules.Rule>(arr.length())
        for (i in 0 until arr.length()) {
            val r = arr.getJSONObject(i)
            val isBottom = r.optBoolean("bottom", false)
            val k = if (r.has("k") && !r.isNull("k")) r.optInt("k", if (isBottom) 0 else i + 1) else if (isBottom) 0 else i + 1
            val n = if (isBottom) r.optInt("n", 150) else r.optInt("n", 0)
            val up = optFiniteDouble(r, "up", -1.0).let { if (it.isFinite() && it >= 0.0) it else -1.0 }
            val dn = optFiniteDouble(r, "dn", -1.0).let { if (it.isFinite() && it >= 0.0) it else -1.0 }
            val t = optFiniteDouble(r, "t", 100.0).let { if (it.isFinite() && it >= 0.0) it else 100.0 }
            val du = r.optInt("du", 0)
            val dd = r.optInt("dd", 0)
            val fu = if (r.optString("fu", "c") == "o") "o" else "c"
            val fd = if (r.optString("fd", "c") == "o") "o" else "c"
            val bm = optFiniteDouble(r, "bm", -0.027)
            val bg = optFiniteDouble(r, "bg", 0.043)
            list.add(AlertRules.Rule(k = k, n = n, bottom = isBottom, up = up, dn = dn, t = t, du = du, dd = dd, fu = fu, fd = fd, bm = bm, bg = bg))
        }
        return list
    }

    /** test=true: 날짜·시간 상관없이 지금 있는 마지막 종가로 계산하고 신호 없어도 알림. */
    fun run(ctx: Context, test: Boolean): R {
        val prefs = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE)
        val cfgRaw = prefs.getString("cfg", null) ?: return R.DONE
        val c = try { JSONObject(cfgRaw) } catch (e: Exception) { return R.DONE }
        if (!test && !c.optBoolean("on")) return R.DONE
        try {
            val sig = c.getString("sig")
            val trd = c.getString("trd")
            val alt = c.optString("alt", "")
            val delay = max(1, c.optInt("delay", 1))
            val always = c.optBoolean("always", false) || test
            val parsedRules = parseRules(c.getJSONArray("rules"))
            if (parsedRules.isEmpty()) return R.DONE
            var maxN = 2
            for (r in parsedRules) maxN = max(maxN, r.n)

            val nowEt = ZonedDateTime.now(ET)
            val targetDate = AlertRules.lastClosedEt(nowEt)
            val targetDateStr = targetDate.toString()
            val endDate = if (test) nowEt.toLocalDate().toString() else targetDateStr
            val from = targetDate.minusDays((maxN * 1.6).toLong() + 30).toString()

            val (body, _) = Yahoo.prices(sig, from, endDate, 10000, 15000)
            val arr = JSONArray(body)
            val dList = ArrayList<String>(arr.length())
            val pList = ArrayList<Double>(arr.length())
            for (i in 0 until arr.length()) {
                val item = arr.getJSONArray(i)
                val p = item.optDouble(1, Double.NaN)
                if (p.isFinite()) {
                    dList.add(item.getString(0))
                    pList.add(p)
                }
            }
            val closed = if (test) {
                AlertRules.ClosedBars(dList.toTypedArray(), pList.toDoubleArray())
            } else {
                AlertRules.filterClosedBars(dList.toTypedArray(), pList.toDoubleArray(), targetDateStr)
            }
            val dates = closed.dates
            val px = closed.px
            if (!test && (dates.isEmpty() || dates.last() != targetDateStr)) return R.RETRY // 아직 기준일 종가 없음(휴장이거나 데이터 지연)
            if (dates.size < 3) return R.ERROR
            val barDate = dates.last()

            val lastAlertDate = prefs.getString("lastAlertDate", null)
            if (AlertRules.shouldSkipDuplicate(test, barDate, lastAlertDate)) return R.DONE

            var vixMap: Map<String, Double>? = null
            var vixStale = false
            if (parsedRules.any { it.bottom }) {
                val (vBody, _) = Yahoo.prices("^VIX", from, endDate, 10000, 15000)
                val vb = JSONArray(vBody)
                val vm = HashMap<String, Double>(vb.length())
                for (j in 0 until vb.length()) {
                    val item = vb.getJSONArray(j)
                    val d = item.getString(0)
                    if (test || d <= targetDateStr) {
                        val v = item.optDouble(1, Double.NaN)
                        if (v.isFinite()) vm[d] = v
                    }
                }
                if (!vm.containsKey(barDate)) {
                    if (!test) return R.RETRY
                    vixStale = true
                }
                vixMap = vm
            }

            val result = AlertRules.evaluate(dates, px, parsedRules, delay, vixMap, vixStale)
            if (result.winner == null && !always) return R.DONE
            val title = AlertRules.formatTitle(trd, result)
            val text = AlertRules.formatBody(sig, alt, barDate, result, test)
            postNote(ctx, title, text)
            if (!test) {
                prefs.edit()
                    .putString("lastAlertDate", barDate)
                    .commit()
            }
            return R.DONE
        } catch (e: Exception) {
            return R.ERROR
        }
    }

    fun notifyError(ctx: Context) = postNote(ctx, "신호 알림: 시세를 가져오지 못했습니다", "미국장 마감 후 시세 조회에 실패했습니다. 네트워크 상태를 확인하고 앱에서 직접 확인하세요.")

    private fun postNote(ctx: Context, title: String, text: String) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("signal", "매일 종가 신호", NotificationManager.IMPORTANCE_HIGH))
        val pi = PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = Notification_Builder(ctx)
        val n = b.setContentTitle(title).setContentText(text.lines().firstOrNull() ?: "")
            .setStyle(android.app.Notification.BigTextStyle().bigText(text))
            .setSmallIcon(com.koolon.backtest.R.drawable.ic_stat_signal).setContentIntent(pi).setAutoCancel(true).build()
        nm.notify((System.currentTimeMillis() / 1000).toInt(), n)
    }

    @Suppress("FunctionName")
    private fun Notification_Builder(ctx: Context): android.app.Notification.Builder =
        if (Build.VERSION.SDK_INT >= 26) android.app.Notification.Builder(ctx, "signal") else android.app.Notification.Builder(ctx)
}
