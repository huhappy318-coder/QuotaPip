import test from 'node:test'
import assert from 'node:assert/strict'
import { periodKeyFor, cleanBudgets, budgetCalc } from '../ui/budget.js'

const U = 1000000n
const noon = (y, m, d) => Math.floor(new Date(y, m - 1, d, 12, 0, 0).getTime() / 1000)
const now = noon(2028, 2, 18)
const s = { now, prefs: {}, accounts: [] }
const raw = (p = {}) => ({ id: 'b1', source: 'manual', period: 'month', currency: 'CNY', limit: '500', reserve: '10', manualSpent: '268', manualKey: '2028-02', threshold: 80, ...p })

test('leap month, cross month, monday week key, filter, overspend', () => {
  assert.equal(periodKeyFor('month', now), '2028-02')
  assert.equal(periodKeyFor('month', noon(2028, 2, 29)), '2028-02')
  assert.equal(periodKeyFor('month', noon(2028, 3, 1)), '2028-03')
  assert.equal(periodKeyFor('month', noon(2028, 1, 31)), '2028-01')
  assert.equal(periodKeyFor('month', noon(2028, 2, 1)), '2028-02')
  assert.equal(periodKeyFor('week', noon(2027, 12, 27)), '2027-12-27')
  assert.equal(periodKeyFor('week', noon(2028, 1, 1)), '2027-12-27')
  assert.equal(periodKeyFor('week', noon(2028, 1, 2)), '2027-12-27')
  assert.equal(periodKeyFor('week', noon(2028, 1, 3)), '2028-01-03')
  const kept = cleanBudgets([raw(), raw({ id: 'neg', limit: '-1' }), raw({ id: 'ccy', currency: 'XYZ' })])
  assert.deepEqual(kept.map((b) => b.id), ['b1'])
  const r = budgetCalc(s, kept[0])
  assert.deepEqual(
    { used: r.used, remaining: r.remaining, suggested: r.suggested, daysLeft: r.period.daysLeft },
    { used: 268n * U, remaining: 232n * U, suggested: 18500000n, daysLeft: 12 },
  )
  assert.ok(typeof r.status === 'string' && r.status !== 'over')
  assert.equal(budgetCalc({ ...s, now: noon(2028, 2, 29) }, kept[0]).period.daysLeft, 1)
  assert.equal(budgetCalc(s, cleanBudgets([raw({ manualKey: '2028-01', manualSpent: '' })])[0]).used, null)
  const o = budgetCalc(s, cleanBudgets([raw({ limit: '100', manualSpent: '180' })])[0])
  assert.equal(o.used, 180n * U)
  assert.equal(o.remaining, -80n * U)
  assert.equal(o.suggested, 0n)
  assert.equal(o.status, 'over')
})

test('invalid budget input is rejected before it can affect planning',()=>{
  for(const item of [{limit:'0'},{reserve:'501'},{manualSpent:'1e6'},{threshold:101},{source:'price',pricePerMillion:'-1'}]){
    assert.deepEqual(cleanBudgets([raw(item)]),[])
  }
})

test('source and model breakdown is not a second bill and missing data stays unknown',async()=>{
  const {midnights}=await import('../ui/tokens.js')
  const rows={input:32,output:10,cached:2,other:0}
  const report={days:[...Array(61).fill(null),rows], facets:[{...rows,day:61,tool:'codex',model:'Opus',project:'Studio',events:1}]}
  const st={...s,mac:true,prefs:{tokens:true},accounts:[{kind:'opus'}],meter:{range:midnights(now,62),data:{opus:report}}}
  const [b]=cleanBudgets([raw({source:'token',model:'Opus'})])
  assert.equal(budgetCalc(st,b).used,42n)
  assert.equal(budgetCalc(st,{...b,project:'not-seen'}).used,null)
  assert.equal(budgetCalc(st,{...b,source:'price',pricePerMillion:'2.50'}).used,105n)
  report.facet_partial=true
  assert.equal(budgetCalc(st,b).used,null)
  assert.equal(budgetCalc(st,{...b,model:null}).used,42n)
  st.prefs.private=true
  assert.equal(budgetCalc(st,b).used,null)
})

test('budget forecast counts the current day only once and excludes missing usage',async()=>{
  const {midnights}=await import('../ui/tokens.js')
  const r={input:100,output:0,cached:20,other:0}
  const meter={range:midnights(now,62),data:{codex:{days:Array(62).fill(r)}}}
  const st={...s,mac:true,prefs:{tokens:true},accounts:[{kind:'codex'}],meter}
  const [b]=cleanBudgets([raw({source:'token',limit:'5000'})])
  assert.equal(budgetCalc(st,b).projected,2900n)
  meter.data.codex.days[61]={...r,input:50}
  assert.equal(budgetCalc(st,b).projected,2900n)
  meter.data.codex.days[61]={...r,input:200}
  assert.equal(budgetCalc(st,b).projected,3000n)
})
