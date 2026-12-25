package com.koolon.backtest

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** Yahoo Finance 일봉 시세 (앱 화면과 매일 알림이 같이 사용). */
object Yahoo {
    /** 반환: (JSON 시세, 종류) — 종류 adj=배당 재투자 반영 수정종가(총수익), close=가격만.
     *  종목 앞에 "TR:" 를 붙이면 [날짜, 하루 가격 범위 ÷ 전일 종가, null] 과 종류 tr (ATR 비상 정지용).
     *  시간 제한(ms): 화면은 기본 20초, 알림 작업은 더 짧게(방송 수신 제한 시간 안에 끝내기 위해) */
    fun prices(symbolIn: String, start: String, end: String, connectMs: Int = 20000, readMs: Int = 20000): Pair<String, String> {
        val tr = symbolIn.startsWith("TR:")
        val symbol = symbolIn.removePrefix("TR:")
        val p1 = LocalDate.parse(start).atStartOfDay().toEpochSecond(ZoneOffset.UTC)
        val p2 = LocalDate.parse(end).plusDays(1).atStartOfDay().toEpochSecond(ZoneOffset.UTC)
        val url = "https://query1.finance.yahoo.com/v8/finance/chart/${URLEncoder.encode(symbol, "utf-8")}" +
            "?period1=$p1&period2=$p2&interval=1d&events=div%2Csplits"
        val c = URL(url).openConnection() as HttpURLConnection
        c.setRequestProperty("User-Agent", "Mozilla/5.0")
        c.connectTimeout = connectMs; c.readTimeout = readMs
        val chart = try {
            if (c.responseCode != 200) error("Yahoo 응답 ${c.responseCode}")
            JSONObject(c.inputStream.bufferedReader().use { it.readText() }).getJSONObject("chart")
        } finally { c.disconnect() }
        val result = chart.optJSONArray("result")
        if (result == null || result.length() == 0)
            error(chart.optJSONObject("error")?.optString("description") ?: "데이터 없음")
        val res = result.getJSONObject(0)
        val ts = res.optJSONArray("timestamp") ?: error("해당 기간 데이터 없음")
        val ind = res.getJSONObject("indicators")
        if (tr) return trueRange(ts, ind.getJSONArray("quote").getJSONObject(0)).toString() to "tr"
        val adjArr = ind.optJSONArray("adjclose")?.getJSONObject(0)?.getJSONArray("adjclose")
        val adj = adjArr ?: ind.getJSONArray("quote").getJSONObject(0).getJSONArray("close")
        val kind = if (adjArr != null) "adj" else "close"
        val q0 = ind.getJSONArray("quote").getJSONObject(0)
        val opn = q0.optJSONArray("open"); val cls = q0.optJSONArray("close")
        val out = JSONArray()
        for (i in 0 until ts.length()) {
            if (adj.isNull(i)) continue
            val d = Instant.ofEpochSecond(ts.getLong(i)).atOffset(ZoneOffset.UTC).toLocalDate().toString()
            // 3번째 값: 수정 시가 = 시가 × (수정종가 ÷ 종가) — 시가 체결 옵션용.
            // 시가나 종가가 없거나 0 이하면 null (엔진이 그날 주문 전체를 종가로 체결). server_20261030.py 의 adj_open 과 같은 규칙
            val a = adj.getDouble(i)
            val op = opn?.optDouble(i, 0.0) ?: 0.0
            val cl = cls?.optDouble(i, 0.0) ?: 0.0
            val o: Any = if (op > 0 && cl > 0) op * a / cl else JSONObject.NULL
            out.put(JSONArray().put(d).put(a).put(o))
        }
        return out.toString() to kind
    }

    /** 하루 가격 범위 비율. 고가·저가가 없으면 종가로 대신한다. server_20261030.py 의 to_tr 와 같은 규칙 */
    private fun trueRange(ts: JSONArray, q: JSONObject): JSONArray {
        val cs = q.getJSONArray("close"); val hs = q.optJSONArray("high"); val ls = q.optJSONArray("low")
        val out = JSONArray()
        var prev = 0.0
        for (i in 0 until ts.length()) {
            val c = cs.optDouble(i, 0.0)
            if (!(c > 0.0)) continue
            val v = AlertRules.trueRange(hs?.optDouble(i, 0.0) ?: 0.0, ls?.optDouble(i, 0.0) ?: 0.0, c, prev)
            if (v.isFinite()) out.put(JSONArray().put(Instant.ofEpochSecond(ts.getLong(i)).atOffset(ZoneOffset.UTC).toLocalDate().toString()).put(v).put(JSONObject.NULL))
            prev = c
        }
        return out
    }
}
