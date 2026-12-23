// E07 (P2) Isolated feasibility experiment: "At recent pace, may run out before reset".
// Product UI stays OFF. Evaluates strict eligibility & abstention rules on synthetic traces.
import test from 'node:test'
import assert from 'node:assert/strict'

function evaluateBurnRate(samples, {resetAt, now, sameIdentity=true, sameWindow=true, isWallet=false}) {
  if (!sameIdentity || !sameWindow || isWallet || !resetAt || resetAt <= now) {
    return {eligible: false, reason: 'ineligible_source'}
  }
  if (!Array.isArray(samples) || samples.length < 6) {
    return {eligible: false, reason: 'too_few_samples'}
  }
  const span = samples.at(-1).at - samples[0].at
  if (span < 3600) {
    return {eligible: false, reason: 'window_too_short'}
  }
  let drops = 0
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1], cur = samples[i]
    if (cur.remaining > prev.remaining) {
      return {eligible: false, reason: 'non_monotonic'}
    }
    if (cur.remaining < prev.remaining) drops++
  }
  if (drops < 3) {
    return {eligible: false, reason: 'insufficient_drops'}
  }
  const used = samples[0].remaining - samples.at(-1).remaining
  const ratePerSec = used / span
  if (ratePerSec <= 0) return {eligible: false, reason: 'flat'}
  const eta = now + samples.at(-1).remaining / ratePerSec
  return {
    eligible: true,
    warn: eta < resetAt,
    reason: eta < resetAt ? 'may_exhaust_before_reset' : 'likely_sufficient'
  }
}

test('E07 burn-rate experiment rejects insufficient, wallet, non-monotonic, and flat traces', () => {
  const base = 1_800_000_000
  const steady = [
    {at: base, remaining: 90},
    {at: base + 900, remaining: 80},
    {at: base + 1800, remaining: 70},
    {at: base + 2700, remaining: 60},
    {at: base + 3600, remaining: 50},
    {at: base + 4500, remaining: 40},
  ]
  assert.equal(evaluateBurnRate(steady, {resetAt: base + 20000, now: base + 4500}).warn, true)
  assert.equal(evaluateBurnRate(steady, {resetAt: base + 6000, now: base + 4500}).warn, false)
  assert.equal(evaluateBurnRate(steady.slice(0, 5), {resetAt: base + 20000, now: base + 4500}).eligible, false)
  assert.equal(evaluateBurnRate(steady, {resetAt: base + 20000, now: base + 4500, isWallet: true}).eligible, false)
  assert.equal(evaluateBurnRate(steady, {resetAt: base + 20000, now: base + 4500, sameIdentity: false}).eligible, false)
  const spike = [...steady.slice(0, 5), {at: base + 4500, remaining: 65}]
  assert.equal(evaluateBurnRate(spike, {resetAt: base + 20000, now: base + 4500}).reason, 'non_monotonic')
  const flat = Array.from({length: 6}, (_, i) => ({at: base + i * 900, remaining: 50}))
  assert.equal(evaluateBurnRate(flat, {resetAt: base + 20000, now: base + 4500}).reason, 'insufficient_drops')
})
