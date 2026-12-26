import test from 'node:test'
import assert from 'node:assert/strict'
import {observePace,paceForRow,paceWarnings,pacePanel,sortedAccounts,allowanceTarget} from '../ui/pace.js'
import {defaults,snapshot} from '../ui/model.js'

const now=1800000000

test('pacing targets split fresh subscription windows without mixing balances or revealing hidden readings',()=>{
  const s={now,prefs:{interval:5,private:false}}
  const row={pool:'general',window:'weekly',remaining:60,reset:now+4*86400,parts:[]}
  const a={id:'codex',kind:'codex',at:now,rows:[row]}
  const snap=JSON.stringify({s,a,row})
  const ok={hours:24,points:15,keep:45}
  const target=(changes={},account={})=>{
    const r={...row,...changes}
    return allowanceTarget(s,{...a,...account,rows:[r]},r)
  }
  assert.deepEqual(allowanceTarget(s,a,row),ok)
  assert.deepEqual(target({window:'5h',remaining:30,reset:now+3*3600}),{hours:1,points:10,keep:20})
  assert.deepEqual(target({remaining:10,reset:now+3*86400}),{hours:24,points:3.3,keep:6.7})
  assert.deepEqual(target({reset:now+7200}),{hours:1,points:30,keep:30})
  for(const reset of [null,now+400*86400,now-1,now+3599,now+7199,Infinity])assert.equal(target({reset}),null)
  for(const remaining of [0,-1,101,NaN,Infinity,'60',null])assert.equal(target({remaining}),null)
  for(const row of [{available:false},{amount:'12'},{currency:'USD'},{pool:'wallet'},{pool:'usage'},{window:'expiry'}])assert.equal(target(row),null)
  for(const k of ['busy','hidden','error','unauthorized'])assert.equal(target({[k]:true},{[k]:true}),null)
  for(const acc of [{muted:['general']},{connected:false},{at:now-600},{at:now+61},{kind:'deepseek'},{kind:'grant'},{kind:'opus'}])assert.equal(target({},acc),null)
  assert.equal(allowanceTarget({...s,prefs:{...s.prefs,private:true}},a,row),null)
  const exhausted={...row,window:'5h',remaining:0}
  assert.equal(allowanceTarget(s,{...a,rows:[row,exhausted]},row),null)
  assert.deepEqual(allowanceTarget(s,{...a,rows:[row,{...exhausted,pool:'extra'}]},row),ok)
  assert.equal(JSON.stringify({s,a,row}),snap)
})

function trace(levels,reset=now+14400){
  const a={id:'codex',kind:'codex',label:'Hidden-name'}
  levels.forEach((remaining,i)=>{
    a.at=now-900*(levels.length-i-1)
    a.rows=[{pool:'general',window:'5h',remaining,reset}]
    observePace(a,a.at)
  })
  return {accounts:[a],now,prefs:{...defaults,history:true}}
}
const assess=s=>paceForRow(s,s.accounts[0])
test('forecast and alerts follow only the current window and never persist CLI samples',()=>{
  const s=trace([90,80,70,60,50,40])
  assert.equal(assess(s).etaIn,3600)
  assert.equal(assess(s).warn,true)
  assert.equal(paceWarnings(s).length,1)
  assert.doesNotMatch(snapshot(s.accounts,s.prefs),/pace|remaining/)
  assert.equal(assess(trace([90,80,70,60,50,40],now+1200)).warn,false)
  s.accounts[0].rows[0].reset++
  assert.ok(!assess(s)?.eligible)
})
test('short observations do not masquerade as five-hour, weekly or monthly history',()=>{
  const brief=assess(trace([97,92,87,82,77,72,67]))
  assert.equal(brief.rates['1h'].perHour,20)
  for(const k of ['5h','7d','30d'])assert.equal(brief.rates[k],null)
  const longer=assess(trace(Array.from({length:21},(_,i)=>97-i*3)))
  assert.equal(longer.rates['5h'].perHour,12)
  assert.equal(longer.rates['7d'],null)
})
test('insufficient, recovering, idle, stale and private samples never trigger a forecast',()=>{
  for(const levels of [[70,60],[90,80,70,60,50,80],[90,80,70,60,50,40,40,40,40,40,40,40]]){
    assert.ok(!assess(trace(levels))?.eligible)
  }
  const s=trace([90,80,70,60,50,40])
  assert.ok(!assess({...s,now:now+900})?.eligible)
  s.prefs.history=false
  assert.ok(!assess(s)?.eligible)
  s.prefs.private=true
  assert.deepEqual(paceWarnings(s),[])
  assert.doesNotMatch(pacePanel(s),/Hidden-name|40%/)
})
test('pinned and hidden accounts survive sorting without mutating manual order',()=>{
  const s=trace([60])
  const a=s.accounts[0]
  s.accounts.push({...a,kind:'agy',id:'agy',rows:[{...a.rows[0],remaining:10}]},{...a,id:'hidden',hidden:true})
  assert.deepEqual(sortedAccounts(s).map(x=>x.id),['agy','codex'])
  s.prefs.pin='codex'
  assert.deepEqual(sortedAccounts(s).map(x=>x.id),['codex','agy'])
  assert.equal(s.accounts[0],a)
})

import {quotaRecord} from '../ui/model.js'
test('normalized readings keep cash, estimates, manual grants and missing readings distinct',()=>{
  const prefs={...defaults}
  const rec=(kind,row={},extra={})=>quotaRecord({kind,id:kind,rows:[row],at:now,...extra},row,prefs,now)
  assert.equal(rec('deepseek').remaining,null)
  assert.equal(rec('deepseek').status,'unknown')
  assert.equal(rec('deepseek',{amount:'0.00',currency:'CNY'}).status,'exhausted')
  assert.equal(rec('codex',{remaining:0}).status,'exhausted')
  assert.equal(rec('codex',{remaining:75}).used,25)
  assert.equal(rec('openrouter',{amount:'2.10',pool:'usage'}).remaining,null)
  assert.equal(rec('openrouter',{amount:'2.10',pool:'usage'}).used,'2.10')
  assert.equal(rec('opus',{amount:'1.20',pool:'offer'}).confidence,'estimated')
  assert.equal(rec('grant',{amount:'1'},{grant:{initial:'2',expires:now+3600}}).status,'expiring')
  assert.equal(rec('grant',{amount:'1'},{grant:{expires:now-1}}).status,'expired')
})
