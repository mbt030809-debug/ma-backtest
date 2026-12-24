package com.koolon.backtest

import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max

/**
 * Android / org.json 의존성이 없는 순수 신호 판정·날짜·포맷·재시도 규칙.
 * backtest/engine_20261030.js 의 신호·우선순위 규칙과 맞춘다.
 */
object AlertRules {
    val ET: ZoneId = ZoneId.of("America/New_York")
    const val CLOSE_CUTOFF_MINUTES = 16 * 60 + 15 // 975: 16:15 ET
    const val MAX_RETRIES = 3
    const val RETRY_DELAY_MS = 20L * 60_000L

    data class Rule(
        val k: Int,
        val n: Int,
        val bottom: Boolean = false,
        val up: Double = -1.0,
        val dn: Double = -1.0,
        val t: Double = 100.0,
        val du: Int = 0,
        val dd: Int = 0,
        val fu: String = "c",
        val fd: String = "c",
        val bm: Double = -0.027,
        val bg: Double = 0.043
    )

    data class BottomEval(val hit: Boolean, val macd: Double, val gap: Double)

    data class Hit(
        val label: String,
        val k: Int,
        val targetPct: Double,
        val delay: Int,
        val fill: String,
        val detail: String,
        val direction: String
    )

    data class SignalResult(
        val winner: Hit?,
        val suppressed: List<Hit>,
        val details: List<String>,
        val vixStale: Boolean = false
    )

    data class ClosedBars(val dates: Array<String>, val px: DoubleArray)

    data class RetryDecision(
        val retry: Boolean,
        val nextAttempt: Int,
        val nextAttemptDay: String,
        val notifyError: Boolean
    )

    private fun f2(v: Double) = String.format(Locale.US, "%.2f", v)
    private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)

    /** 엔진 pctTxt 와 동일: 정수면 "100%", 소수면 최대 둘째 자리까지("33.5%"). */
    fun fmtPct(v: Double): String {
        if (!v.isFinite()) return "-"
        val rounded = String.format(Locale.US, "%.2f", v)
        val trimmed = rounded.trimEnd('0').trimEnd('.')
        return "${if (trimmed == "-0" || trimmed.isEmpty()) "0" else trimmed}%"
    }

    /** 입력 순서를 신뢰하지 않고 엔진 우선순위 오름차순(바닥 → n 오름차순 → k 오름차순)으로 정렬한다. */
    fun sortRules(rules: List<Rule>): List<Rule> =
        rules.sortedWith(compareBy({ if (it.bottom) 0 else 1 }, { it.n }, { it.k }))

    /** 뉴욕 시각 16:15 이후면 오늘, 이전이면 어제. 토·일요일은 금요일로 이동한다. */
    fun lastClosedEt(nowEt: ZonedDateTime): LocalDate {
        val et = nowEt.withZoneSameInstant(ET)
        var d = if (et.hour * 60 + et.minute >= CLOSE_CUTOFF_MINUTES) et.toLocalDate() else et.toLocalDate().minusDays(1)
        while (d.dayOfWeek == DayOfWeek.SATURDAY || d.dayOfWeek == DayOfWeek.SUNDAY) {
            d = d.minusDays(1)
        }
        return d
    }

    /** 기준일(cutoffDate) 이하의 확정 봉만 남긴다. */
    fun filterClosedBars(dates: Array<String>, px: DoubleArray, cutoffDate: String): ClosedBars {
        val n = minOf(dates.size, px.size)
        val fd = ArrayList<String>(n)
        val fp = ArrayList<Double>(n)
        for (i in 0 until n) {
            if (dates[i] <= cutoffDate) {
                fd.add(dates[i])
                fp.add(px[i])
            }
        }
        return ClosedBars(fd.toTypedArray(), fp.toDoubleArray())
    }

    /** 단순 이동평균 (직접 합산: 엔진 ma()와 동일). */
    fun ma(px: DoubleArray, end: Int, n: Int): Double {
        var t = 0.0
        for (j in end - n + 1..end) t += px[j]
        return t / n
    }

    /** VIX 종가를 신호 종목 날짜 배열에 맞춰 정렬(빈 값은 직전 유한값 유지). */
    fun alignVix(dates: Array<String>, vixMap: Map<String, Double>): DoubleArray {
        var lastV = Double.NaN
        return DoubleArray(dates.size) { i ->
            val v = vixMap[dates[i]]
            if (v != null && v.isFinite()) {
                lastV = v
                v
            } else {
                lastV
            }
        }
    }

    /**
     * 바닥 신호(엔진 bottomFlags 와 동일):
     * MACD(12·26)/가격 < mTh 이고 VIX/100 − 21일 실현변동성(연환산) > gTh 인 마지막 날이면 true.
     */
    fun bottom(px: DoubleArray, vx: DoubleArray, mTh: Double, gTh: Double): BottomEval {
        val n = px.size
        val last = n - 1
        if (n < 21 || vx.size != n) return BottomEval(false, Double.NaN, Double.NaN)
        if (!px[last].isFinite() || px[last] <= 0.0) return BottomEval(false, Double.NaN, Double.NaN)
        fun ema(k: Int): Double {
            val al = 2.0 / (k + 1)
            var p = Double.NaN
            for (i in 0 until n) {
                val v = px[i]
                p = if (p.isFinite()) v * al + p * (1.0 - al) else v
            }
            return p
        }
        val macd = (ema(12) - ema(26)) / px[last]
        val lr = DoubleArray(n) {
            if (it == 0) 0.0
            else if (px[it] > 0.0 && px[it - 1] > 0.0 && px[it].isFinite() && px[it - 1].isFinite())
                Math.log(px[it] / px[it - 1])
            else Double.NaN
        }
        var m = 0.0
        for (j in last - 20..last) m += lr[j]
        m /= 21.0
        var q = 0.0
        for (j in last - 20..last) {
            val d = lr[j] - m
            q += d * d
        }
        val rv = Math.sqrt(q / 21.0) * Math.sqrt(252.0)
        val gap = vx[last] / 100.0 - rv
        val hit = macd.isFinite() && gap.isFinite() && macd < mTh && gap > gTh
        return BottomEval(hit, macd, gap)
    }

    /**
     * 같은 날짜의 중복 알림 여부를 판정한다.
     * - 테스트 알림(test=true)은 절대 막지 않는다.
     * - 같은 기준일의 신호는 설정이 바뀌어도 한 번만 보낸다.
     */
    fun shouldSkipDuplicate(test: Boolean, barDate: String, lastAlertDate: String?): Boolean =
        !test && !lastAlertDate.isNullOrEmpty() && barDate == lastAlertDate

    /** 재시도 판정: 같은 targetDay 기준 최대 maxRetries 회까지만 재시도한다. */
    fun decideRetry(
        failed: Boolean,
        isError: Boolean,
        targetDay: String,
        prevAttemptDay: String,
        prevAttempt: Int,
        maxRetries: Int = MAX_RETRIES
    ): RetryDecision {
        val attempt = if (prevAttemptDay == targetDay) prevAttempt else 0
        return if (failed && attempt < maxRetries) {
            RetryDecision(retry = true, nextAttempt = attempt + 1, nextAttemptDay = targetDay, notifyError = false)
        } else {
            RetryDecision(retry = false, nextAttempt = 0, nextAttemptDay = "", notifyError = isError)
        }
    }

    /** 모든 규칙을 엔진 우선순위 오름차순으로 평가해 단일 최종 승리 신호와 무시된 신호 목록을 돌려준다. */
    fun evaluate(
        dates: Array<String>,
        px: DoubleArray,
        rules: List<Rule>,
        defaultDelay: Int,
        vixMap: Map<String, Double>?,
        vixStale: Boolean = false
    ): SignalResult {
        val dflt = max(1, defaultDelay)
        val sorted = sortRules(rules)
        val last = px.size - 1
        val vx = if (sorted.any { it.bottom } && vixMap != null) alignVix(dates, vixMap) else null

        val hits = ArrayList<Hit>()
        val rawDetails = ArrayList<Pair<Int?, String>>() // (hits index if hit, detail text)

        for (r in sorted) {
            val rdU = if (r.du > 0) r.du else dflt
            val rdD = if (r.dd > 0) r.dd else dflt
            val fU = if (r.fu == "o") "시가" else "종가"
            val fD = if (r.fd == "o") "시가" else "종가"

            if (r.bottom) {
                val target = if (r.t.isFinite() && r.t >= 0.0) r.t else 100.0
                val ev = if (vx != null) bottom(px, vx, r.bm, r.bg) else BottomEval(false, Double.NaN, Double.NaN)
                val st = "MACD/가격 ${f2(ev.macd * 100)}% (기준 ${f2(r.bm * 100)}% 미만) · VIX−실현변동성 ${f2(ev.gap * 100)}%p (기준 ${f2(r.bg * 100)}%p 초과)"
                if (ev.hit) {
                    val h = Hit(
                        label = "바닥 신호",
                        k = r.k,
                        targetPct = target,
                        delay = rdU,
                        fill = fU,
                        detail = st,
                        direction = "bt"
                    )
                    rawDetails.add(hits.size to st)
                    hits.add(h)
                } else {
                    rawDetails.add(null to "• 바닥 신호 없음\n   $st")
                }
                continue
            }

            val name = if (r.k > 0) "이평${r.k} ${r.n}일선" else "${r.n}일선"
            if (r.n < 2 || last - 1 - r.n + 1 < 0) {
                rawDetails.add(null to "• $name: 데이터 부족")
                continue
            }
            val m = ma(px, last, r.n)
            val pm = ma(px, last - 1, r.n)
            val finiteOk = m.isFinite() && pm.isFinite() && px[last].isFinite() && px[last - 1].isFinite()
            val up = finiteOk && px[last - 1] <= pm && px[last] > m
            val dn = finiteOk && px[last - 1] >= pm && px[last] < m
            val upT = if (r.up.isFinite() && r.up >= 0.0) r.up else -1.0
            val dnT = if (r.dn.isFinite() && r.dn >= 0.0) r.dn else -1.0
            val diff = if (m.isFinite() && m > 0.0) "${if (px[last] > m) "위 +" else "아래 -"}${f1(abs(px[last] / m - 1.0) * 100.0)}%" else "-"
            val st = "종가 ${f2(px[last])} · ${r.n}일선 ${f2(m)} ($diff)"

            when {
                up && upT >= 0.0 -> {
                    val h = Hit("$name 상향 돌파", r.k, upT, rdU, fU, st, "up")
                    rawDetails.add(hits.size to st)
                    hits.add(h)
                }
                up -> rawDetails.add(null to "• $name 상향 돌파 (목표 비율 칸이 비어 무시)\n   $st")
                dn && dnT >= 0.0 -> {
                    val h = Hit("$name 하향 돌파", r.k, dnT, rdD, fD, st, "dn")
                    rawDetails.add(hits.size to st)
                    hits.add(h)
                }
                dn -> rawDetails.add(null to "• $name 하향 돌파 (목표 비율 칸이 비어 무시)\n   $st")
                else -> rawDetails.add(null to "• $name 신호 없음\n   $st")
            }
        }

        val winnerIndex = if (hits.isNotEmpty()) hits.size - 1 else -1
        val winner = if (winnerIndex >= 0) hits[winnerIndex] else null
        val suppressed = if (hits.size > 1) hits.subList(0, hits.size - 1).toList() else emptyList()
        val details = rawDetails.map { (hitIdx, text) ->
            if (hitIdx == null) {
                text
            } else {
                val h = hits[hitIdx]
                val icon = if (h.direction == "dn") "📉" else "📈"
                val tag = if (hitIdx == winnerIndex) "[최종]" else "[하위 우선순위로 무시됨]"
                "• $tag $icon ${h.label} → 주식 비중 ${fmtPct(h.targetPct)} · ${h.delay}거래일 뒤 ${h.fill} 체결\n   $text"
            }
        }
        return SignalResult(winner, suppressed, details, vixStale)
    }

    fun formatTitle(trd: String, result: SignalResult): String =
        if (result.winner != null) "🔔 $trd 주식 비중 조정 신호" else "$trd 신호 없음"

    fun formatBody(
        sig: String,
        alt: String,
        barDate: String,
        result: SignalResult,
        test: Boolean
    ): String {
        val sb = StringBuilder()
        val winner = result.winner
        if (winner != null) {
            val icon = if (winner.direction == "dn") "📉" else "📈"
            sb.append("[최종 신호] $icon ${winner.label} → 주식 비중 ${fmtPct(winner.targetPct)} · ${winner.delay}거래일 뒤 ${winner.fill} 체결")
            for (sup in result.suppressed) {
                val sIcon = if (sup.direction == "dn") "📉" else "📈"
                sb.append("\n↳ [하위 우선순위로 무시됨] $sIcon ${sup.label} → 주식 비중 ${fmtPct(sup.targetPct)} · ${sup.delay}거래일 뒤 ${sup.fill} 체결")
            }
            sb.append("\n")
        } else {
            sb.append("충족된 신호 없음\n")
        }
        if (result.details.isNotEmpty()) {
            sb.append(result.details.joinToString("\n"))
            sb.append("\n")
        }
        sb.append("신호 종목 $sig · 기준일 $barDate 종가 · 체결은 위 표기한 거래일 뒤 가격(종가 또는 시가), 총자산 대비 주식 비중을 목표 %로 맞춤(적으면 매수·많으면 매도). 지연 중 새 신호가 나오면 마지막 신호만 따름")
        if (winner != null && alt.isNotEmpty()) sb.append("\n줄어든 주식 비중은 $alt 로 보유")
        if (result.vixStale) sb.append("\nVIX 미갱신(직전값 사용)")
        if (test) sb.append("\n(테스트 알림 — 장중이면 현재가 기준)")
        return sb.toString()
    }
}
