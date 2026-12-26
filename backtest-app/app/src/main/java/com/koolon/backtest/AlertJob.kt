package com.koolon.backtest

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlin.math.max

/** 미국장 마감 후 종가 기준으로 규칙(이평선·ROC·HV) 신호와 HV 비중조절 목표, 비상 정지, 고점 대비 하락 차단을 계산해 알림을 띄운다 (엔진과 같은 규칙). */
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
            if (r.optBoolean("bottom", false)) continue // 옛 설정의 바닥 신호(삭제된 규칙)
            val k = if (r.has("k") && !r.isNull("k")) r.optInt("k", i + 1) else i + 1
            val n = r.optInt("n", 0)
            val ty = r.optString("ty", "ma").let { if (it == "roc" || it == "hv" || it == "vote") it else "ma" }
            val th = optFiniteDouble(r, "th", 0.0)
            val up = optFiniteDouble(r, "up", -1.0).let { if (it.isFinite() && it >= 0.0) it else -1.0 }
            val dn = optFiniteDouble(r, "dn", -1.0).let { if (it.isFinite() && it >= 0.0) it else -1.0 }
            val du = r.optInt("du", 0)
            val dd = r.optInt("dd", 0)
            val fu = if (r.optString("fu", "c") == "o") "o" else "c"
            val fd = if (r.optString("fd", "c") == "o") "o" else "c"
            list.add(AlertRules.Rule(k = k, n = n, ty = ty, th = th, up = up, dn = dn, du = du, dd = dd, fu = fu, fd = fd))
        }
        return list
    }

    private fun parseHv(c: JSONObject): AlertRules.HvCfg? {
        val h = c.optJSONObject("hv") ?: return null
        val n = h.optInt("n", 20)
        val vol = optFiniteDouble(h, "vol", 0.5)
        val lev = optFiniteDouble(h, "lev", 3.0)
        val step = optFiniteDouble(h, "step", 0.2)
        val init = optFiniteDouble(h, "init", 1.0)
        if (n < 2 || !(vol > 0.0) || !(lev > 0.0) || !step.isFinite() || !init.isFinite()) throw IllegalArgumentException("hv")
        return AlertRules.HvCfg(n, vol, lev, step, init, h.optString("s", ""))
    }

    private fun parseBrake(c: JSONObject): AlertRules.BrakeCfg? {
        val b = c.optJSONObject("bk") ?: return null
        val n = b.optInt("n", 252)
        val th = optFiniteDouble(b, "th", 0.4)
        val init = optFiniteDouble(b, "init", 1.0)
        if (n < 2 || !(th > 0.0) || !init.isFinite()) throw IllegalArgumentException("bk")
        return AlertRules.BrakeCfg(n, th, init, b.optString("s", ""), if (b.optString("ty", "hv") == "atr") "atr" else "hv", null, max(0, b.optInt("d", 0)))
    }

    /** 고점 대비 하락 차단 설정. 필드가 없으면(끔) null. */
    private fun parsePk(c: JSONObject): AlertRules.PkCfg? {
        val p = c.optJSONObject("pk") ?: return null
        val n = p.optInt("n", 252)
        val sell = optFiniteDouble(p, "sell", 0.15)
        val back = optFiniteDouble(p, "back", 0.075)
        val init = optFiniteDouble(p, "init", 1.0)
        if (n < 2 || !(sell > 0.0 && sell < 1.0) || !(back >= 0.0 && back < sell) || !init.isFinite()) throw IllegalArgumentException("pk")
        return AlertRules.PkCfg(n, sell, back, init, p.optString("s", ""))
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
            val hv = parseHv(c)
            val bk = parseBrake(c)
            val pk = parsePk(c)
            if (parsedRules.isEmpty() && hv == null && bk == null && pk == null) return R.DONE
            val maxN = max(2, AlertRules.need(parsedRules, hv, bk, pk))

            val nowEt = ZonedDateTime.now(ET)
            val targetDate = AlertRules.lastClosedEt(nowEt)
            val targetDateStr = targetDate.toString()
            val endDate = if (test) nowEt.toLocalDate().toString() else targetDateStr
            // HV 비중조절·비상 정지·하락 차단은 백테스트 시작일부터 목표 비중을 이어 계산하므로 그 앞 워밍업까지 받는다
            val startDate = (hv?.start ?: bk?.start ?: pk?.start)?.let { try { LocalDate.parse(it) } catch (e: Exception) { null } }
            val origin = if (startDate != null && startDate.isBefore(targetDate)) startDate else targetDate
            val from = origin.minusDays((maxN * 1.6).toLong() + 30 + (if (parsedRules.any { it.ty == "vote" }) AlertRules.VOTE_EXTRA else 0L)).toString()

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

            var brake = bk
            if (bk != null && bk.ty == "atr") { // ATR 은 고가·저가가 필요해 하루 가격 범위를 따로 받는다
                val ta = JSONArray(Yahoo.prices("TR:$sig", from, endDate, 10000, 15000).first)
                val tm = HashMap<String, Double>(ta.length())
                for (i in 0 until ta.length()) ta.getJSONArray(i).let { tm[it.getString(0)] = it.optDouble(1, Double.NaN) }
                if (!test && !tm.containsKey(barDate)) return R.RETRY
                brake = bk.withTr(DoubleArray(dates.size) { tm[dates[it]] ?: Double.NaN })
            }
            val result = AlertRules.evaluate(dates, px, parsedRules, delay, hv, brake, pk)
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
