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

    /** ty: "ma" 이평선 / "roc" / "hv" / "vote" 이평선 투표(n 은 VOTE_N). th 는 hv 기준값(0.25 = 25%). */
    data class Rule(
        val k: Int,
        val n: Int,
        val ty: String = "ma",
        val th: Double = 0.0,
        val up: Double = -1.0,
        val dn: Double = -1.0,
        val du: Int = 0,
        val dd: Int = 0,
        val fu: String = "c",
        val fd: String = "c"
    )

    /** HV 비중조절. init 은 초기 주식 비율(0~1), start 는 백테스트 시작일. */
    data class HvCfg(val n: Int, val vol: Double, val lev: Double, val step: Double, val init: Double, val start: String)

    /** 비상 정지: HV(n) 또는 ATR(n, ty="atr") 이 th 를 넘은 동안 0%. tr 은 시세와 같은 날짜의 하루 가격 범위 비율. init·start 는 HvCfg 와 같음. */
    class BrakeCfg(val n: Int, val th: Double, val init: Double, val start: String, val ty: String = "hv", val tr: DoubleArray? = null, val d: Int = 0) {
        fun withTr(v: DoubleArray) = BrakeCfg(n, th, init, start, ty, v, d)
        /** 탈출 지연(일). 0 이면 정하지 않음 = 기준을 넘은 날 바로 정지. */
        val wait: Int get() = max(1, d)
        val name: String get() = if (ty == "atr") "ATR$n" else "HV$n"
    }

    /** 마지막 날의 HV 비중조절 상태: target 목표 비중(0~1), changed 마지막 날에 주문이 나는지, rule 그 주문을 낸 규칙(HV 때문이면 null). */
    data class HvState(val target: Double, val changed: Boolean, val rule: Hit?, val hv: Double, val scale: Double)

    /** 고점 대비 하락 차단. sell·back 은 양수 소수(0.15 = 고점보다 15% 아래). init·start 는 HvCfg 와 같다. */
    data class PkCfg(val n: Int, val sell: Double, val back: Double, val init: Double, val start: String)

    /** 마지막 날의 차단 상태. base 는 차단이 없을 때의 목표 비중(비상 정지 중이면 0), target 은 changed 일 때 낼 주문의 목표, rule 은 비상 정지도 없을 때의 목표, braked 는 비상 정지 중인지. */
    data class PkState(val blocked: Boolean, val prevBlocked: Boolean, val base: Double, val target: Double, val changed: Boolean, val drop: Double, val peak: Double, val rule: Double, val braked: Boolean)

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
        val details: List<String>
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

    /** 입력 순서를 신뢰하지 않고 엔진 우선순위 오름차순(n 오름차순 → k 오름차순)으로 정렬한다. */
    fun sortRules(rules: List<Rule>): List<Rule> =
        rules.sortedWith(compareBy({ it.n }, { it.k }))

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

    /** 규칙·HV 비중조절 계산에 필요한 시세 일수(엔진 ruleNeed 와 동일). */
    fun need(rules: List<Rule>, hv: HvCfg?, bk: BrakeCfg? = null, pk: PkCfg? = null): Int =
        maxOf(rules.maxOfOrNull { if (it.ty == "ma") it.n else it.n + 1 } ?: 0, if (hv != null) hv.n + 1 else 0, if (bk != null) bk.n + bk.wait else 0, pk?.n ?: 0)

    /** 최근 n일(당일 포함) 종가의 최고값. 자료가 모자라면 NaN. */
    fun peak(px: DoubleArray, i: Int, n: Int): Double {
        if (i < n - 1) return Double.NaN
        var m = 0.0
        for (j in i - n + 1..i) if (px[j] > m) m = px[j]
        return if (m > 0.0 && px[i] > 0.0) m else Double.NaN
    }

    /** 고점 대비 하락 차단 상태를 백테스트 시작일부터 이어 계산한다 (엔진 brakeEvents → peakBlock + peakEvents 와 동일). */
    fun peakState(dates: Array<String>, px: DoubleArray, sorted: List<Rule>, hv: HvCfg?, bk: BrakeCfg?, pk: PkCfg, dflt: Int): PkState {
        val last = px.size - 1
        val needN = need(sorted, hv, bk, pk)
        val hvBase = if (hv != null) DoubleArray(px.size) { hv.init } else null
        if (hv != null && hvBase != null) hvState(dates, px, sorted, hv, dflt, needN - 1) { i, w -> hvBase[i] = w }
        var b = false; var pb = false; var base = pk.init; var cur = pk.init
        var rule = pk.init; var off = false // rule: 비상 정지도 차단도 없을 때의 목표
        var changed = false; var hi = Double.NaN; var dd = Double.NaN
        for (i in max(0, needN - 1)..last) {
            if (dates[i] < pk.start) continue
            hi = peak(px, i, pk.n)
            dd = px[i] / hi - 1.0
            pb = b
            if (dd <= -pk.sell + 1e-12) b = true else if (dd >= -pk.back - 1e-12) b = false
            var hit = false
            if (hvBase != null) { hit = hvBase[i] != rule; rule = hvBase[i] }
            else for (r in sorted) hitAt(px, i, r, dflt, "")?.let { rule = it.targetPct / 100.0; hit = true }
            val was = off
            off = bk != null && brakeRun(px, i, bk) >= bk.wait
            if (off) { hit = !was; base = 0.0 }
            else { if (was) hit = rule > 0.0; base = rule }
            changed = false
            if (!b && !pb) { if (hit) cur = base }
            else { val w = if (b) 0.0 else base; if (w != cur) { cur = w; changed = true } }
        }
        return PkState(b, pb, base, cur, changed, dd, hi, rule, off)
    }

    /** ROC(n) = 오늘 ÷ n거래일 전 − 1. 값이 없으면 NaN. */
    fun roc(px: DoubleArray, i: Int, n: Int): Double = if (i >= n) px[i] / px[i - n] - 1.0 else Double.NaN

    /** HV(n): 일간 로그수익률의 표본표준편차 × √252 (엔진 hvSeries 와 동일). */
    fun hv(px: DoubleArray, i: Int, n: Int): Double {
        if (i < n || n < 2) return Double.NaN
        var m = 0.0
        for (j in i - n + 1..i) m += Math.log(px[j] / px[j - 1])
        m /= n
        var q = 0.0
        for (j in i - n + 1..i) {
            val d = Math.log(px[j] / px[j - 1]) - m
            q += d * d
        }
        return Math.sqrt(q / (n - 1) * 252.0)
    }

    /** 하루 가격 범위 ÷ 전일 종가. 고가·저가가 없으면(0 이하) 종가로 대신하고, 전일 종가가 없으면 NaN. */
    fun trueRange(high: Double, low: Double, c: Double, prev: Double): Double {
        if (!(prev > 0.0)) return Double.NaN
        val h = if (high > 0.0) max(high, c) else c
        val l = if (low > 0.0) minOf(low, c) else c
        return maxOf(h - l, abs(h - prev), abs(l - prev)) / prev
    }

    /** 비상 정지 지표 값 (엔진 brakeSeries 와 동일). */
    fun brakeValue(px: DoubleArray, i: Int, b: BrakeCfg): Double {
        if (b.ty != "atr") return hv(px, i, b.n)
        if (i < b.n || b.n < 2) return Double.NaN
        var m = 0.0
        for (j in i - b.n + 1..i) {
            val t = if (b.tr != null && j < b.tr.size) b.tr[j] else Double.NaN
            m += if (t.isFinite()) t else abs(px[j] / px[j - 1] - 1.0)
        }
        return m / b.n
    }

    /** i 번째 날까지 기준을 넘은 날이 이어진 수(탈출 지연까지만 셈). 탈출 지연만큼 이어지면 정지 (엔진 brakeFlags 와 동일). */
    fun brakeRun(px: DoubleArray, i: Int, b: BrakeCfg): Int {
        var c = 0
        while (c < b.wait && i - c >= 0 && brakeValue(px, i - c, b) > b.th) c++
        return c
    }

    val VOTE_A = intArrayOf(120, 130, 140, 150, 160, 170, 180, 190, 200)
    val VOTE_B = intArrayOf(380, 410, 440, 470, 500, 530)
    const val VOTE_N = 530
    const val VOTE_EXTRA = 600L

    private var votePx: DoubleArray? = null
    private var voteV = DoubleArray(0)

    private fun maCross(px: DoubleArray, i: Int, n: Int): Int {
        if (i - n < 0) return 0
        val la = ma(px, i - 1, n)
        val lb = ma(px, i, n)
        return if (px[i - 1] <= la && px[i] > lb) 1 else if (px[i - 1] >= la && px[i] < lb) -1 else 0
    }

    /** 보유에 투표한 조합의 비율 (엔진 voteSeries 와 동일). 같은 배열이면 다시 계산하지 않는다. */
    @Synchronized
    fun vote(px: DoubleArray): DoubleArray {
        if (votePx === px) return voteV
        val cnt = IntArray(px.size)
        val longUp = VOTE_B.map { b -> BooleanArray(px.size) { maCross(px, it, b) > 0 } }
        for (a in VOTE_A) {
            val st = IntArray(VOTE_B.size) { -1 }
            for (i in a - 1 until px.size) {
                val c = maCross(px, i, a)
                val above = if (px[i] > ma(px, i, a)) 1 else 0
                for (k in st.indices) {
                    if (longUp[k][i] || c > 0) st[k] = 1 else if (c < 0) st[k] = 0 else if (st[k] < 0) st[k] = above
                    cnt[i] += st[k]
                }
            }
        }
        val v = DoubleArray(px.size) { if (it >= VOTE_N - 1) cnt[it].toDouble() / (VOTE_A.size * VOTE_B.size) else Double.NaN }
        votePx = px
        voteV = v
        return v
    }

    /** i 번째 날의 돌파: 1 상향, -1 하향, 0 없음 (엔진 ruleFlags 와 동일). */
    fun cross(px: DoubleArray, i: Int, r: Rule): Int {
        if (i < 1 || r.n < 2) return 0
        if (r.ty == "vote") {
            val v = vote(px)
            if (!v[i - 1].isFinite() || !v[i].isFinite()) return 0
            return if (v[i - 1] < 0.5 && v[i] >= 0.5) 1 else if (v[i - 1] >= 0.5 && v[i] < 0.5) -1 else 0
        }
        val a: Double
        val b: Double
        val la: Double
        val lb: Double
        if (r.ty == "ma") {
            if (i - r.n < 0) return 0
            a = px[i - 1]; b = px[i]; la = ma(px, i - 1, r.n); lb = ma(px, i, r.n)
        } else {
            val hvTy = r.ty == "hv"
            a = if (hvTy) hv(px, i - 1, r.n) else roc(px, i - 1, r.n)
            b = if (hvTy) hv(px, i, r.n) else roc(px, i, r.n)
            la = if (hvTy) r.th else 0.0
            lb = la
        }
        if (!a.isFinite() || !b.isFinite() || !la.isFinite() || !lb.isFinite()) return 0
        return if (a <= la && b > lb) 1 else if (a >= la && b < lb) -1 else 0
    }

    private fun ruleName(r: Rule): String = when (r.ty) {
        "vote" -> "규칙${r.k} 이평선 투표"
        "roc" -> "규칙${r.k} ROC${r.n}"
        "hv" -> "규칙${r.k} HV${r.n}(${fmtPct(r.th * 100)})"
        else -> if (r.k > 0) "이평${r.k} ${r.n}일선" else "${r.n}일선"
    }

    /** i 번째 날에 켜진 규칙 신호(목표 비율이 빈 방향은 제외). */
    private fun hitAt(px: DoubleArray, i: Int, r: Rule, dflt: Int, detail: String): Hit? {
        val c = cross(px, i, r)
        val t = if (c > 0) r.up else if (c < 0) r.dn else -1.0
        if (c == 0 || !t.isFinite() || t < 0.0) return null
        val d = if (c > 0) r.du else r.dd
        val fill = if ((if (c > 0) r.fu else r.fd) == "o") "시가" else "종가"
        val way = if (r.ty == "ma") (if (c > 0) "상향 돌파" else "하향 돌파") else (if (c > 0) "기준 위로" else "기준 아래로")
        return Hit("${ruleName(r)} $way", r.k, t, if (d > 0) d else dflt, fill, detail, if (c > 0) "up" else "dn")
    }

    /** 백테스트 시작일부터 마지막 날까지 목표 비중을 이어 계산한다 (엔진 hvEvents 와 동일). */
    fun hvState(dates: Array<String>, px: DoubleArray, sorted: List<Rule>, h: HvCfg, dflt: Int, first: Int = need(sorted, h) - 1, onDay: ((Int, Double) -> Unit)? = null): HvState {
        val last = px.size - 1
        var base = h.init
        var cur = h.init
        var changed = false
        var by: Hit? = null
        var v = Double.NaN
        var sc = 1.0
        for (i in max(0, first)..last) {
            if (dates[i] < h.start) continue
            var e: Hit? = null
            for (r in sorted) hitAt(px, i, r, dflt, "")?.let { e = it }
            e?.let { base = it.targetPct / 100.0 }
            v = hv(px, i, h.n)
            sc = if (v > 0.0) minOf(1.0, h.vol / (h.lev * v)) else 1.0
            val w = Math.floor(base * sc * 10.0 + 0.5) / 10.0
            changed = w != cur && (w == 0.0 || w == 1.0 || abs(w - cur) >= h.step - 1e-9)
            by = if (changed) e else null
            if (changed) cur = w
            onDay?.invoke(i, cur)
        }
        return HvState(cur, changed, by, v, sc)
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

    /** 규칙 평가에 비상 정지를 얹는다 (엔진 brakeEvents 와 동일). first 는 계산을 시작하는 날의 위치. */
    private fun evaluateBrake(
        dates: Array<String>,
        px: DoubleArray,
        rules: List<Rule>,
        defaultDelay: Int,
        hvCfg: HvCfg?,
        bk: BrakeCfg?,
        first: Int
    ): SignalResult {
        if (bk == null) return evaluateRules(dates, px, rules, defaultDelay, hvCfg, first)
        val dflt = max(1, defaultDelay)
        val last = px.size - 1
        val sorted = sortRules(rules)
        val r = evaluateRules(dates, px, rules, defaultDelay, hvCfg, first)
        val v = brakeValue(px, last, bk)
        val run = brakeRun(px, last, bk)
        val off = run >= bk.wait
        val prevIn = last - 1 >= first && last >= 1 && dates[last - 1] >= bk.start
        val was = prevIn && brakeRun(px, last - 1, bk) >= bk.wait
        val line = "${bk.name} ${f1(v * 100.0)}% · 기준 ${fmtPct(bk.th * 100)}"
        if (!off && !was) return r.copy(details = listOf(if (run > 0) "⚠ 비상 정지 대기 $run/${bk.wait}일째 ($line)" else "비상 정지: 정상 ($line)") + r.details)
        val win = if (off) {
            if (was) null else Hit("비상 정지", 0, 0.0, if (bk.d > 0) 1 else dflt, "종가", line, "dn")
        } else {
            // 해제: 정지 중에 기억한 목표로 복귀
            val base = if (hvCfg != null) hvState(dates, px, sorted, hvCfg, dflt, first).target * 100.0 else {
                var t = bk.init * 100.0
                for (i in max(0, first)..last) {
                    if (dates[i] < bk.start) continue
                    for (x in sorted) hitAt(px, i, x, dflt, "")?.let { t = it.targetPct }
                }
                t
            }
            if (base > 0.0) Hit("비상 정지 해제", 0, base, dflt, "종가", line, "up") else null
        }
        val ds = r.details.map { it.replace("[최종]", "[정지 중 신호]").replace("[하위 우선순위로 무시됨]", "[정지 중 신호]").replace("현재 목표 비중", "정지가 없을 때 목표 비중") }
        return SignalResult(win, emptyList(), listOf(if (off) "⛔ 비상 정지 중: 주식 0% ($line)" else "비상 정지 해제 ($line)") + ds)
    }

    /** 규칙 → HV 비중조절 → 비상 정지 → 고점 대비 하락 차단 순서로 평가해 최종 신호 하나를 돌려준다. */
    fun evaluate(
        dates: Array<String>,
        px: DoubleArray,
        rules: List<Rule>,
        defaultDelay: Int,
        hvCfg: HvCfg? = null,
        bk: BrakeCfg? = null,
        pkCfg: PkCfg? = null
    ): SignalResult {
        val first = need(rules, hvCfg, bk, pkCfg) - 1
        val r0 = evaluateBrake(dates, px, rules, defaultDelay, hvCfg, bk, first)
        if (pkCfg == null) return r0
        val dflt = max(1, defaultDelay)
        val s = peakState(dates, px, sortRules(rules), hvCfg, bk, pkCfg, dflt)
        val c = px[px.size - 1]
        val st = if (!s.peak.isFinite()) "데이터 부족"
            else "종가 ${f2(c)} · ${pkCfg.n}일 고점 ${f2(s.peak)} 대비 ${f1(s.drop * 100.0)}%"
        val head = "• 고점 대비 하락 차단: ${if (s.blocked) "차단 중" else "정상"} (매도 -${fmtPct(pkCfg.sell * 100)} · 복귀 -${fmtPct(pkCfg.back * 100)})\n   $st"
        if (!s.blocked && !s.prevBlocked) return r0.copy(details = r0.details + head)
        val tag = if (s.blocked) "[차단 중이라 체결 안 함]" else "[복귀 비중에 반영]"
        val ds = r0.details.map { it.replace("[최종]", tag).replace("📊 현재 목표 비중", "📊 차단이 없을 때 목표 비중") }
        val win = if (!s.changed) null
            else if (s.blocked) Hit("고점 대비 ${fmtPct(pkCfg.sell * 100)} 이상 하락", 0, 0.0, dflt, "종가", st, "pkout")
            else Hit("고점 대비 ${fmtPct(pkCfg.back * 100)} 이내로 회복", 0, s.target * 100.0, dflt, "종가", st, "pkin")
        val base = if (s.blocked) listOf(if (s.braked) "• 비상 정지도 걸려 있음. 둘 다 풀리면 적용할 규칙 비중 ${fmtPct(s.rule * 100)}" else "• 복귀할 때 적용할 규칙 비중 ${fmtPct(s.base * 100)}") else emptyList()
        return SignalResult(win, emptyList(), listOf(head) + base + ds)
    }

    /** 모든 규칙을 엔진 우선순위 오름차순으로 평가해 단일 최종 승리 신호와 무시된 신호 목록을 돌려준다. */
    private fun evaluateRules(
        dates: Array<String>,
        px: DoubleArray,
        rules: List<Rule>,
        defaultDelay: Int,
        hvCfg: HvCfg?,
        first: Int
    ): SignalResult {
        val dflt = max(1, defaultDelay)
        val sorted = sortRules(rules)
        val last = px.size - 1
        val hits = ArrayList<Hit>()
        val rawDetails = ArrayList<Pair<Int?, String>>() // (hits index if hit, detail text)

        for (r in sorted) {
            val name = ruleName(r)
            if (r.n < 2 || last - 1 < (if (r.ty == "ma" || r.ty == "vote") r.n - 1 else r.n)) {
                rawDetails.add(null to "• $name: 데이터 부족")
                continue
            }
            val st = when (r.ty) {
                "vote" -> "종가 ${f2(px[last])} · 찬성률 ${f1(vote(px)[last] * 100.0)}% (기준 50%)"
                "roc" -> "종가 ${f2(px[last])} · ${r.n}거래일 전보다 ${f1(roc(px, last, r.n) * 100.0)}%"
                "hv" -> "HV${r.n} ${f1(hv(px, last, r.n) * 100.0)}% (기준 ${fmtPct(r.th * 100)})"
                else -> {
                    val m = ma(px, last, r.n)
                    val diff = if (m.isFinite() && m > 0.0) "${if (px[last] > m) "위 +" else "아래 -"}${f1(abs(px[last] / m - 1.0) * 100.0)}%" else "-"
                    "종가 ${f2(px[last])} · ${r.n}일선 ${f2(m)} ($diff)"
                }
            }
            val c = cross(px, last, r)
            val h = hitAt(px, last, r, dflt, st)
            if (h != null) {
                rawDetails.add(hits.size to st)
                hits.add(h)
            } else if (c != 0) {
                val way = if (r.ty == "ma") (if (c > 0) "상향 돌파" else "하향 돌파") else (if (c > 0) "기준 위로" else "기준 아래로")
                rawDetails.add(null to "• $name $way (목표 비율 칸이 비어 무시)\n   $st")
            } else {
                rawDetails.add(null to "• $name 신호 없음\n   $st")
            }
        }

        if (hvCfg != null) {
            val s = hvState(dates, px, sorted, hvCfg, dflt, first)
            val pct = s.target * 100.0
            val line = "HV${hvCfg.n} ${f1(s.hv * 100.0)}% · 배수 ${f1(s.scale * 100.0)}%"
            val by = s.rule
            val win = if (!s.changed) null
                else if (by != null) by.copy(targetPct = pct)
                else Hit("HV 비중조절", 0, pct, dflt, "종가", line, "hv")
            val ds = rawDetails.map { (i, t) -> if (i == null) t else "• ${hits[i].label} (규칙 목표 ${fmtPct(hits[i].targetPct)})\n   $t" }
            return SignalResult(win, emptyList(), listOf("📊 현재 목표 비중 ${fmtPct(pct)} ($line)") + ds)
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
        return SignalResult(winner, suppressed, details)
    }

    fun formatTitle(trd: String, result: SignalResult): String =
        if (result.winner?.direction == "pkout") "🔔 $trd 전량 매도 신호 (고점 대비 하락)"
        else if (result.winner?.direction == "pkin") "🔔 $trd 주식 비중 ${fmtPct(result.winner.targetPct)} 복귀 신호"
        else if (result.winner != null) "🔔 $trd 주식 비중 ${fmtPct(result.winner.targetPct)} 신호" else "$trd 신호 없음"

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
            val icon = if (winner.direction == "dn" || winner.direction == "pkout") "📉" else "📈"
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
        sb.append("신호 종목 $sig · 기준일 $barDate 종가")
        if (winner != null && alt.isNotEmpty()) sb.append("\n줄어든 주식 비중은 $alt 로 보유")
        if (test) sb.append("\n(테스트 알림 — 장중이면 현재가 기준)")
        return sb.toString()
    }
}
