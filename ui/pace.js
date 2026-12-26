import {providers, keyOf, visibleReadings, mainReading, stale, isExpiringSoon, isPoolAlertMuted} from './model.js'
import {t, esc, countdown, displayValue, metric, nameOf, windowName} from './labels.js'

// Quota pacing: forecast only from repeated, fresh readings of the same
// window/cycle. Percentage and wallet (amount) windows are always handled
// independently; their rates are never summed or mixed. CLI accounts keep
// samples only in the in-memory a.pace list set by observePace (never saved);
// other accounts already have s.history[a.id], maintained by the caller.

const MIN_SAMPLES = 6
const MIN_SPAN = 3600
const MIN_DROPS = 3
const MAX_POINTS = 1000
const SORTS = ['manual', 'urgent', 'remaining', 'recent', 'provider', 'account']
const NON_FORECAST_POOLS = ['estimated', 'cap', 'spent', 'usage']

const finiteNum = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const num = v => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (v == null || v === '') return null
  if (!/^\d+(\.\d+)?$/.test(String(v))) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
export const sortMode = s => (SORTS.includes(s?.prefs?.sort) ? s.prefs.sort : 'urgent')
const nowOf = (s, a) => (Number.isFinite(s?.now) ? s.now : Number.isFinite(a?.at) ? a.at : 0)
const activeGapFor = s => {
  const interval = finiteNum(s?.prefs?.interval)
  if (!interval || interval <= 0) return 7200
  return Math.max(1800, Math.min(7200, interval * 180))
}
const freshLimitFor = s => {
  const interval = finiteNum(s?.prefs?.interval)
  return Math.max(activeGapFor(s), interval ? interval * 120 : 1800)
}

// An even split of the current window, independent of history and usage forecasts.
const windowHours = {'5h':5, daily:24, weekly:168, '7d':168, monthly:744}
export function allowanceTarget(s, a, row) {
  if (!s?.prefs || s.prefs.private || !a || !row || a.hidden || a.busy || a.unauthorized || a.connected === false) return null
  if (!['codex','agy','grok','minimax','minimax-int'].includes(a.kind)) return null
  const cap = windowHours[row.window]
  const left = row.remaining
  if (!Number.isFinite(cap) || !Number.isFinite(left) || left <= 0 || left > 100) return null
  if (![s.now, a.at, row.reset].every(Number.isSafeInteger) || a.at <= 0) return null
  if (row.available === false || row.amount != null || row.currency || row.pool === 'wallet' || NON_FORECAST_POOLS.includes(row.pool)) return null
  const open = visibleReadings(a)
  if (!open.includes(row) || stale(a, s.prefs.interval, s.now, row)) return null
  if (open.some(r => r.pool === row.pool && (r.available === false || r.remaining === 0))) return null
  const sec = row.reset - s.now
  if (sec < 7200 || sec > cap * 3600 + 60) return null
  const hours = sec >= 2 * 86400 ? 24 : 1
  const tenths = Math.floor(left * hours * 36000 / sec + 1e-9)
  if (!tenths) return null
  return {hours, points:tenths / 10, keep:(Math.ceil(left * 10 - 1e-9) - tenths) / 10}
}

export function targetText({hours, keep}) {
  const unit = hours === 1 ? 'hour' : 'hours'
  return t(`建议 ${hours} 小时后保留 ${keep}%`, `Aim for ${keep}% left in ${hours} ${unit}`)
}


export function formatPaceDuration(sec) {
  if (!finiteNum(sec) || sec <= 0) return t('很快', 'soon')
  const mins = Math.max(1, Math.ceil(sec / 60))
  const d = Math.floor(mins / 1440), h = Math.floor(mins / 60) % 24, m = mins % 60
  return d
    ? (h ? t(`${d} 天 ${h} 小时`, `${d}d ${h}h`) : t(`${d} 天`, `${d}d`))
    : h
      ? (m ? t(`${h} 小时 ${m} 分钟`, `${h}h ${m}m`) : t(`${h} 小时`, `${h}h`))
      : t(`${m} 分钟`, `${m}m`)
}

export function observePace(a, now) {
  if (!a || !Array.isArray(a.rows) || !a.rows.length) return
  if (!Number.isFinite(now) || !Number.isFinite(a.at)) return
  if (a.sample || a.hidden || a.error) return
  // Non-CLI accounts already append to s.history; never duplicate them here.
  if (!providers[a.kind]?.cli) return
  const point = {
    at: now,
    values: a.rows.map(r => ({
      key: keyOf(r), pool: r.pool, window: r.window,
      remaining: r.remaining ?? null, amount: r.amount ?? null,
      currency: r.currency ?? null, reset: r.reset ?? null, available: r.available ?? null
    }))
  }
  if (!Array.isArray(a.pace)) a.pace = []
  const last = a.pace.at(-1)
  if (last && Number.isFinite(last.at) && now < last.at) return
  if (last && last.at === now) a.pace[a.pace.length - 1] = point
  else a.pace.push(point)
  const cutoff = now - 30 * 86400
  a.pace = a.pace.filter(p => Number.isFinite(p?.at) && p.at >= cutoff).slice(-MAX_POINTS)
}

function pointValues(p) {
  if (Array.isArray(p?.values)) return p.values.map(v => ({
    at: p.at, key: v.key || keyOf(v), pool: v.pool, window: v.window,
    remaining: v.remaining ?? null, amount: v.amount ?? null,
    currency: v.currency ?? null, reset: v.reset ?? null
  }))
  if (p && (p.key || p.pool)) return [{
    at: p.at, key: p.key || keyOf(p), pool: p.pool, window: p.window,
    remaining: p.remaining ?? null, amount: p.amount ?? null,
    currency: p.currency ?? null, reset: p.reset ?? null
  }]
  return []
}

function seriesMap(s, a) {
  const cli = providers[a.kind]?.cli
  if (!s?.prefs?.history || s.prefs.private || s.sample) return new Map()
  const source = cli ? (a.pace || []) : (s?.history?.[a.id] || [])
  const flat = []
  for (const p of source) flat.push(...pointValues(p))
  // Include the reading currently on the account so a just-finished refresh
  // (whose history/pace append may lag by one render) is the last sample.
  if (Number.isFinite(a.at) && Array.isArray(a.rows)) {
    for (const r of a.rows) flat.push({
      at: a.at, key: keyOf(r), pool: r.pool, window: r.window,
      remaining: r.remaining ?? null, amount: r.amount ?? null,
      currency: r.currency ?? null, reset: r.reset ?? null
    })
  }
  const byKeyAt = new Map()
  for (const pt of flat) {
    if (!Number.isFinite(pt.at) || !pt.key) continue
    byKeyAt.set(`${pt.at}|${pt.key}`, pt)
  }
  const map = new Map()
  for (const pt of [...byKeyAt.values()].sort((x, y) => x.at - y.at)) {
    if (!map.has(pt.key)) map.set(pt.key, [])
    map.get(pt.key).push(pt)
  }
  return map
}

const valueOf = (pt, type) => (type === 'percent' ? finiteNum(pt.remaining) : num(pt.amount))
const stepsOf = (points, type) => points.slice(1).map((cur, i) => {
  const prev = points[i]
  return {
    start: prev.at, end: cur.at, dt: cur.at - prev.at,
    startVal: valueOf(prev, type), endVal: valueOf(cur, type),
    drop: valueOf(prev, type) != null && valueOf(cur, type) != null ? valueOf(prev, type) - valueOf(cur, type) : null
  }
})

function trailingSegment(points, type, activeGap) {
  let seg = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1], cur = points[i]
    const pv = valueOf(prev, type), cv = valueOf(cur, type)
    const split = cur.at - prev.at > activeGap || cur.at - prev.at <= 0
      || (prev.reset != null && cur.reset != null && cur.reset !== prev.reset)
      || (prev.currency && cur.currency && cur.currency !== prev.currency)
      || (pv != null && cv != null && cv > pv + 1e-9)
    if (split) seg = [cur]
    else seg.push(cur)
  }
  return seg
}

function isMutation(steps, type) {
  const drops = steps.filter(st => st.drop != null && st.drop > 0)
  if (type === 'percent' && steps.some(st => st.drop != null && st.drop > 35)) return true
  if (type === 'wallet' && steps.some(st => st.startVal > 0 && st.drop != null && st.drop > 0.6 * st.startVal)) return true
  const rates = drops.filter(st => st.dt > 0).map(st => st.drop / st.dt * 3600).sort((x, y) => x - y)
  if (rates.length >= 3) {
    const median = rates[Math.floor(rates.length / 2)]
    if (median > 0) {
      const threshold = type === 'percent' ? 10 : Infinity
      if (drops.some(st => st.dt > 0 && st.drop / st.dt * 3600 > 10 * median && st.drop > threshold)) return true
      if (type === 'wallet' && drops.some(st => st.dt > 0 && st.drop / st.dt * 3600 > 10 * median && st.startVal > 0 && st.drop > 0.1 * st.startVal)) return true
    }
  }
  return false
}

function dayStart(now) {
  const d = new Date(now * 1000)
  d.setHours(0, 0, 0, 0)
  return Math.floor(d.getTime() / 1000)
}

function lookbackRates(points, type, activeGap, now, lastAt) {
  const steps = stepsOf(points, type)
  const windows = [
    ['1h', lastAt - 3600], ['5h', lastAt - 5 * 3600],
    ['today', dayStart(now)], ['7d', lastAt - 7 * 86400], ['30d', lastAt - 30 * 86400]
  ]
  const rates = {}
  for (const [name, start] of windows) {
    // Long lookbacks require observations reaching the start of the
    // window. Allow one sampling interval at the 30-day retention edge.
    const tolerance = name === '30d' ? Math.min(activeGap, 3600) : 0
    if (name !== 'today' && points[0].at > start + tolerance) {
      rates[name] = null
      continue
    }
    let drop = 0, activeSec = 0, count = 0
    for (const st of steps) {
      if (st.start < start || st.end > lastAt || st.dt <= 0 || st.dt > activeGap) continue
      if (st.drop == null || st.drop <= 0) continue
      drop += st.drop; activeSec += st.dt; count++
    }
    rates[name] = activeSec >= 600 && drop > 0
      ? {perHour: drop / activeSec * 3600, drop, activeSec, steps: count}
      : null
  }
  return rates
}

function assessWithSeries(s, a, row, map) {
  if (!s || !a || !row) return null
  if (s.prefs?.private || s.sample || a.sample || a.hidden || a.error) return null
  if (!visibleReadings(a).includes(row)) return null
  const now = nowOf(s, a)
  if (stale(a, s.prefs?.interval, now, row)) return null
  const type = row.remaining != null ? 'percent' : 'wallet'
  const base = {
    accountId: a.id, account: a, row, pool: row.pool, window: row.window,
    key: keyOf(row), type, currency: row.currency ?? null, reset: row.reset ?? null,
    value: type === 'percent' ? row.remaining : num(row.amount),
    eligible: false, reason: 'ineligible_source', warn: false
  }
  if (!(base.value > 0) || row.available === false || a.kind==='opus') return base
  if (type === 'wallet' && (a.grant || NON_FORECAST_POOLS.includes(row.pool) || row.window === 'spent')) return base
  if (type === 'percent' && (!row.reset || row.reset <= now)) return base

  const all = (map.get(keyOf(row)) || [])
    .filter(pt => valueOf(pt, type) != null)
    .filter(pt => (pt.reset ?? null) === (row.reset ?? null))
    .filter(pt => (pt.currency ?? null) === (row.currency ?? null))
  if (!all.length) return {...base, reason: 'no_samples'}
  const last = all.at(-1)
  const activeGap = activeGapFor(s)
  const rates = lookbackRates(all, type, activeGap, now, last.at)
  const seg = trailingSegment(all, type, activeGap)
  const segSteps = stepsOf(seg, type)
  const drops = segSteps.filter(st => st.drop != null && st.drop > 0).length
  const span = seg.at(-1).at - seg[0].at
  if (now - last.at > freshLimitFor(s)) return {...base, reason: 'stale_sample', rates, lastAt: last.at, samples: seg.length}
  if (seg.length < MIN_SAMPLES) return {...base, reason: 'too_few_samples', rates, lastAt: last.at, samples: seg.length}
  if (span < MIN_SPAN) return {...base, reason: 'window_too_short', rates, lastAt: last.at, samples: seg.length}
  if (drops < MIN_DROPS) return {...base, reason: 'insufficient_drops', rates, lastAt: last.at, samples: seg.length}
  if (isMutation(segSteps, type)) return {...base, reason: 'unstable', rates, lastAt: last.at, samples: seg.length}

  // ETA uses recent active steps when they are well grounded, otherwise the
  // whole trailing segment's active steps. Long inactive gaps split the
  // segment above, so a cross-night average never becomes the ETA rate.
  const activeSteps = segSteps.filter(st => st.dt > 0 && st.dt <= activeGap && st.drop != null && st.drop > 0)
  if (!activeSteps.length || now - activeSteps.at(-1).end >= 3600) return {...base, reason: 'idle', rates}
  const totalDrop = activeSteps.reduce((sum, st) => sum + st.drop, 0)
  const totalActive = activeSteps.reduce((sum, st) => sum + st.dt, 0)
  let ratePerSec = totalActive > 0 ? totalDrop / totalActive : 0
  const recent = activeSteps.filter(st => st.end > last.at - 3600)
  const recentDrop = recent.reduce((sum, st) => sum + st.drop, 0)
  const recentActive = recent.reduce((sum, st) => sum + st.dt, 0)
  const recentDrops = recent.filter(st => st.drop > 0).length
  if (recent.length >= 3 && recentDrops >= 2 && recentActive >= 900 && recentDrop > 0) {
    ratePerSec = recentDrop / recentActive
  }
  if (!(ratePerSec > 0)) return {...base, reason: 'flat', rates, lastAt: last.at, samples: seg.length}
  const lastVal = valueOf(last, type)
  const eta = last.at + lastVal / ratePerSec
  if (eta<=now) return {...base, reason:'stale_sample',rates}
  const warn = type === 'percent' ? eta < row.reset : eta - now < 86400
  return {
    ...base, eligible: true, reason: warn ? 'may_exhaust_before_reset' : 'likely_sufficient',
    warn, rates, lastAt: last.at, samples: seg.length, span,
    ratePerSec, perHour: ratePerSec * 3600, eta, etaIn: eta - now,
    earlyBy: type === 'percent' ? Math.max(0, row.reset - eta) : 0
  }
}

export function paceForRow(s, a, row) {
  const target = row || (a ? mainReading(a) : null)
  if (!target) return null
  return assessWithSeries(s, a, target, seriesMap(s, a))
}

export function paceAssessments(s) {
  if (!s || s.prefs?.private || s.sample) return []
  const out = []
  for (const a of sortedAccounts(s)) {
    const map = seriesMap(s, a)
    for (const row of visibleReadings(a)) {
      const asm = assessWithSeries(s, a, row, map)
      if (asm) out.push(asm)
    }
  }
  return out
}

const prefixOf = c => ({CNY: '¥', USD: '$', credits: ''})[c] ?? (c ? c + ' ' : '')
const fmtNum = v => {
  if (!Number.isFinite(v)) return ''
  return String(Number(v.toPrecision(2)))
}
function rateText(asm) {
  const fmt = v => (asm.type === 'percent' ? `${fmtNum(v)}${t(' 个百分点/小时', ' pp/h')}` : `${prefixOf(asm.currency)}${fmtNum(v)}/h`)
  const labels = {'1h': t('1小时', '1h'), '5h': t('5小时', '5h'), today: t('今日', 'Today'), '7d': t('7天', '7d'), '30d': t('30天', '30d')}
  const parts = Object.entries(asm.rates || {})
    .filter(([, r]) => r && Number.isFinite(r.perHour))
    .map(([k, r]) => `${labels[k]} ${fmt(r.perHour)}`)
  return parts.length ? `${t('活跃速度', 'Active pace')} · ${parts.join(' · ')}` : ''
}
function etaText(asm, now) {
  if (!asm?.eligible) return ''
  const dur = formatPaceDuration(Math.max(0, asm.eta - now))
  if (asm.type === 'wallet') return t(`余额参考 · 约可用 ${dur}`, `Balance ref · ~${dur} at recent pace`)
  return asm.warn
    ? t(`预计 ${dur} 后耗尽 · 恢复前可能不足`, `May run out in ~${dur}, before reset`)
    : t(`按当前速度约可用 ${dur}`, `About ${dur} at current pace`)
}
export function paceText(s, a, row) {
  const asm = paceForRow(s, a, row)
  return asm?.eligible ? etaText(asm, nowOf(s, a)) : ''
}
export function paceDetailText(s, a, row) {
  const asm = paceForRow(s, a, row)
  if (!asm?.eligible) return ''
  return [etaText(asm, nowOf(s, a)), rateText(asm)].filter(Boolean).join(' · ')
}

export function paceSummaryCandidate(s) {
  if (!s || s.prefs?.private || s.sample) return null
  let best = null
  for (const a of s.accounts || []) {
    if (a.hidden || a.sample || a.error) continue
    const map = seriesMap(s, a)
    for (const row of visibleReadings(a)) {
      const asm = assessWithSeries(s, a, row, map)
      if (!asm?.eligible || !asm.warn || asm.type !== 'percent') continue
      if (isPoolAlertMuted(s.prefs, a.id, row.pool)) continue
      if (!best || asm.earlyBy > best.assessment.earlyBy) {
        const pool = a.kind === 'agy' && row?.pool ? ' · ' + row.pool.replace(/ models$/i, '') : ''
        best = {
          id: a.id, rank: 1, row, remaining: row.remaining, assessment: asm,
          title: nameOf(a) + pool,
          detail: windowName(row.window) + t('剩余 ', ' left ') + displayValue(row)
            + ' · ' + t('按当前速度可能提前 ', 'At current pace may finish ')
            + formatPaceDuration(asm.earlyBy) + t('耗尽', ' early')
        }
      }
    }
  }
  return best
}

export function paceWarnings(s) {
  if (!s || s.prefs?.private || s.sample) return []
  const out = []
  for (const a of s.accounts || []) {
    if (a.hidden || a.sample || a.error) continue
    const map = seriesMap(s, a)
    for (const row of visibleReadings(a)) {
      const asm = assessWithSeries(s, a, row, map)
      if (!asm?.eligible || !asm.warn) continue
      if (isPoolAlertMuted(s.prefs, a.id, row.pool)) continue
      const body = asm.type === 'wallet'
        ? `${nameOf(a)} · ${prefixOf(asm.currency)}${fmtNum(asm.value)} · ${t('余额参考预计约可用 ', 'Balance ref ~')}${formatPaceDuration(asm.etaIn)}${t('，仅供参考', ' (reference only)')}`
        : `${nameOf(a)} · ${windowName(row.window)}${t('剩余 ', ' left ')}${displayValue(row)} · ${t('按当前速度可能在恢复前耗尽', 'may run out before reset at current pace')}`
      out.push({
        key: `pace:${a.id}:${keyOf(row)}:${row.reset || row.currency || ''}`,
        body, accountId: a.id, pool: row.pool
      })
    }
  }
  return out
}

function accountInfo(s, a) {
  const row = mainReading(a)
  const now = nowOf(s, a)
  const err = row ? stale(a, s.prefs?.interval, now, row) : 'empty'
  const asm = row ? paceForRow(s, a, row) : null
  const expiring = isExpiringSoon(a, now)
  return {a, row, err, asm, expiring, amount: row?.remaining == null ? num(row?.amount) : null}
}
const cmpStr = (x, y) => (x < y ? -1 : x > y ? 1 : 0)

export function sortedAccounts(s) {
  const visible = (s?.accounts || []).filter(a => !a.hidden)
  const mode = sortMode(s)
  if (mode === 'manual' || s.prefs.private) return [...visible]
  const pinned = s.prefs?.pin ? visible.find(a => a.id === s.prefs.pin) : null
  const rest = visible.filter(a => a !== pinned)
  const index = new Map(visible.map((a, i) => [a.id, i]))
  const infos = new Map(rest.map(a => [a.id, accountInfo(s, a)]))
  const threshold = finiteNum(s.prefs?.threshold) ?? 20
  const urgency = info => {
    const {row, err, asm, expiring} = info
    if ((err && err !== 'pending') || row?.available === false || row?.remaining === 0) return [0, row?.remaining ?? 999]
    if (asm?.eligible && asm.warn && asm.type === 'percent') return [1, asm.etaIn ?? 1e9]
    if (expiring) return [1, 1e9]
    if (row?.remaining != null && row.remaining <= threshold) return [2, row.remaining]
    if (row?.remaining != null) return [3, 0]
    if (asm?.eligible && asm.type === 'wallet') return [4, (asm.etaIn ?? 1e9) / 86400]
    if (info.amount != null) return [5, 0]
    return [6, 999]
  }
  const byTuple = (x, y) => {
    const ix = infos.get(x.id), iy = infos.get(y.id)
    let tx, ty
    if (mode === 'remaining') {
      tx = ix.row?.remaining != null ? [0, ix.row.remaining] : [1, ix.amount ?? 1e12]
      ty = iy.row?.remaining != null ? [0, iy.row.remaining] : [1, iy.amount ?? 1e12]
    } else {
      tx = urgency(ix); ty = urgency(iy)
    }
    if (tx[0] !== ty[0]) return tx[0] - ty[0]
    // Amount windows group by currency so money is never ranked against %.
    if (tx[0] >= 4 || mode === 'remaining') {
      const c = cmpStr(ix.row?.currency || '', iy.row?.currency || '')
      if (c) return c
    }
    if (tx[1] !== ty[1]) return tx[1] - ty[1]
    return (index.get(x.id) ?? 0) - (index.get(y.id) ?? 0)
  }
  let sorted
  if (mode === 'recent') {
    sorted = [...rest].sort((x, y) =>
      ((y.lastViewed || 0) - (x.lastViewed || 0)) || ((index.get(x.id) ?? 0) - (index.get(y.id) ?? 0)))
  } else if (mode === 'provider') {
    sorted = [...rest].sort((x, y) =>
      cmpStr(providers[x.kind]?.name || x.kind || '', providers[y.kind]?.name || y.kind || '')
      || ((index.get(x.id) ?? 0) - (index.get(y.id) ?? 0)))
  } else if (mode === 'account') {
    const key = a => `${providers[a.kind]?.name || a.kind || ''} ${a.label || ''}`.trim().toLowerCase()
    sorted = [...rest].sort((x, y) => cmpStr(key(x), key(y)) || ((index.get(x.id) ?? 0) - (index.get(y.id) ?? 0)))
  } else {
    sorted = [...rest].sort(byTuple)
  }
  return pinned ? [pinned, ...sorted] : sorted
}

export function pacePanel(s) {
  const heading = t('额度预测', 'Quota forecast')
  const empty = note => `<section class="pace-panel" aria-label="${esc(heading)}"><div class="pace-head"><b>${esc(heading)}</b></div><p class="pace-note">${esc(note)}</p></section>`
  if (!s?.accounts?.length) return empty(t('暂无账户', 'No accounts yet'))
  if (s.prefs?.private) return empty(t('已隐藏读数', 'Readings hidden'))
  if (s.sample) return empty(t('样例数据不做预测', 'Demo data — no forecast'))
  const now = nowOf(s, null)
  if (!s.prefs.history) return empty(t('开启本地趋势后，可根据实际读数预测。CLI 样本仅保留到退出应用。','Enable local trends to forecast from readings. CLI samples last until you quit.'))
  const assessments = paceAssessments(s).filter(x => x.reason!=='ineligible_source')
  const eligible = assessments.filter(a => a.eligible)
  let items = ''
  if (eligible.length) {
    items = [...eligible]
      .sort((x, y) => (Number(y.warn) - Number(x.warn)) || (x.eta - y.eta))
      .map(asm => {
        const a = asm.account, row = asm.row
        const rates = rateText(asm)
        const walletNote = asm.type === 'wallet'
          ? `<small class="pace-ref">${esc(t('仅按余额变化参考，不是账单。', 'Balance-change reference only — not a bill.'))}</small>` : ''
        const resetLine = asm.type === 'percent' && row.reset
          ? `<small>${esc(countdown(row.reset, now))}</small>` : ''
        return `<article class="pace-item ${asm.warn ? 'pace-warn-item' : ''}">
          <div class="pace-top"><b>${esc(nameOf(a))} · ${esc(metric(row))}</b><strong>${esc(displayValue(row, false))}</strong></div>
          <p class="pace-eta">${esc(etaText(asm, now))}</p>
          ${resetLine}${rates ? `<small class="pace-rates">${esc(rates)}</small>` : ''}${walletNote}
        </article>`
      }).join('')
  } else {
    return empty(t('正在积累使用数据。需要同一周期内至少 6 次读数、3 次下降，并覆盖至少 1 小时。','Gathering data. Forecasting needs six readings and three decreases over at least an hour in one cycle.'))
  }
  return `<section class="pace-panel" aria-label="${esc(heading)}">
    <div class="pace-head"><b>${esc(heading)}</b><span>${esc(t('按最近活跃速度估计', 'Estimated from recent active pace'))}</span></div>
    <p class="pace-note">${esc(t('样本不足时不预测 · 不会自动切换或花费', 'No forecast without enough samples · Never switches or spends automatically'))}</p>
    <div class="pace-items">${items}</div>
  </section>`
}
