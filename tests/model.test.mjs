import {test} from 'node:test'
import assert from 'node:assert/strict'
import {grantRecord,uniqueLabel} from '../ui/model.js'
import {nameOf} from '../ui/labels.js'
import {defaults, providers, primary, mainReading, tighterWindow, isExpiringSoon, expiringEventFor, tightestTrayLabel, demo, stateOf, stale, eventFor, backoff, due, snapshot, loadSettings, appendHistory, pruneHistory, percentage, inQuietHours, isPoolAlertMuted, resetAlertBaseline} from '../ui/model.js'
import {countdown, cooldownLeft} from '../ui/labels.js'

const now=1797850000
test('duplicate labels receive stable numbers and regional subscriptions stay distinct',()=>{
  const a={kind:'kimi',label:''}
  const b={...a,label:'#2'}
  assert.equal(uniqueLabel([a,b],'kimi',''),'#3')
  assert.equal(uniqueLabel([a,b],'kimi','',a),'')
  assert.notEqual(nameOf(a),nameOf({...a,kind:'kimi-int'}))
  assert.equal(uniqueLabel([{...a,label:'X'.repeat(36)}],'kimi','X'.repeat(36)).length,36)
})
test('muting a model group persists, excludes all windows and prevents low alerts',()=>{
  const row={pool:'A',window:'5h',remaining:32,reset:900}
  const a={id:'agy',kind:'agy',label:'',at:123,rows:[row,{...row,pool:'B',remaining:58}],muted:['A']}
  assert.equal(mainReading(a).pool,'B')
  assert.equal(eventFor(a,[{...row,remaining:4}],defaults,135),null)
  assert.deepEqual(loadSettings(snapshot([a],defaults)).accounts[0].muted,['A'])
  a.rows=[row]
  assert.equal(stale(a,5,135),'muted')
})
test('a pending reset affects only the shared pool, not an unrelated pinned model',()=>{
  const a={kind:'agy',at:123,rows:[
    {pool:'one',window:'5h',reset:122,remaining:50},
    {pool:'two',window:'5h',reset:500,remaining:27},
    {pool:'one',window:'weekly',reset:800,remaining:87}
  ],focus:'two/5h/'}
  assert.equal(stale(a,5,130),'')
  assert.equal(stale(a,5,130,a.rows[0]),'pending')
  assert.equal(stale(a,5,130,a.rows[2]),'pending')
  a.focus='one/weekly/'
  assert.equal(stale(a,5,130),'pending')
  assert.equal(stale(a,5,130,a.rows[1]),'')
})
test('low alerts deduplicate jitter inside one reset window and do not reveal a CLI switch',()=>{
  for(const kind of ['codex','minimax','agy']){
    const row={pool:'example',window:'5h',remaining:21,reset:49999}
    const a={kind,at:4,rows:[row]}
    const events=[18,21,18].map(remaining=>{
      const next=[{...row,remaining}]
      const result=eventFor(a,next,defaults,5)
      a.rows=next
      return result?.type??null
    })
    assert.deepEqual(events,['low',null,null])
    assert.equal(eventFor(a,[{...row,reset:68000}],defaults,10),null)
  }
})
test('manual credit retains its source, expires locally and never polls',()=>{
  const id='aef01234-daa9-4e93-a100-5fafa408c726'
  const data={amount:'37.48',currency:'USD',at:now,expires:now+7200}
  const a=grantRecord(id,'Event',data)
  const b=loadSettings(snapshot([a],defaults)).accounts[0]
  assert.deepEqual(b.grant,data)
  assert.equal(due(a,5,now+4000,true),false)
  assert.equal(stale(b,5,now+4000),'')
  assert.equal(stale(b,5,now+7200),'expired')
  for(const amount of ['1e4','-10','NaN','','<script>']) assert.throws(()=>grantRecord(id,'Event',{...data,amount}))
})
test('fixed account is not replaced by a larger balance',()=>{
  const list=demo(now)
  assert.equal(primary(list,null),list[0])
  assert.equal(primary(list,'sample-b'),list[1])
  list[1].hidden=true
  assert.equal(primary(list,'sample-b'),list[0])
  assert.equal(primary([],null),undefined)
  assert.equal(mainReading(list[0]).remaining,8)
  list[0].focus='codex/weekly/'
  assert.equal(mainReading(list[0]).remaining,46)
})
test('missing, old and stale values are distinct from zero',()=>{
  const [a,,bad]=demo(now)
  assert.equal(stateOf(bad,defaults,now),'old')
  assert.equal(stateOf(a,defaults,now),'low')
  a.rows[0].remaining=0
  assert.equal(stateOf(a,defaults,now),'empty')
  assert.equal(stale(a,5,now+600),'old')
  assert.equal(stale(a,5,now+4680),'pending')
  assert.equal(stale({rows:[]},5,now),'empty')
  assert.equal(percentage(0.04),'<1%')
  assert.equal(percentage(99.98),'>99%')
})
test('limit applies to manual retries, revoked credentials stop background work',()=>{
  const a={...demo(now)[1],...backoff('limited:700',1,now)}
  assert.equal(due(a,5,now+699,true),false)
  assert.equal(due(a,5,now+700),true)
  Object.assign(a,backoff('auth',1,now))
  assert.equal(due(a,5,now+3600),false)
  assert.equal(due(a,5,now+3600,true),true)
  assert.equal(due({},0,now),false)
  assert.equal(backoff('network',15,now).retry,now+3600)
})
test('no alert until confirmed transition with the same identity',()=>{
  const a=demo(now)[1]
  const low=[{...a.rows[0],remaining:10}]
  assert.equal(eventFor(a,low,defaults,now),null)
  a.sample=false
  assert.equal(eventFor(a,low,defaults,now).type,'low')
  a.rows=low
  assert.equal(eventFor(a,low,defaults,now),null)
  const end=low[0].reset
  const restored=[{...low[0],remaining:100,reset:end+604800}]
  assert.equal(eventFor(a,restored,defaults,end-1),null)
  assert.equal(eventFor(a,restored,defaults,end+1).type,'restored')
  a.kind='codex'
  assert.equal(eventFor(a,restored,defaults,end+1),null)
})
test('preferences and sample snapshots never include tokens, live values or failures',()=>{
  const a={...demo(now)[0],id:'codex',sample:false,secret:'never-copy',error:'private_error'}
  const raw=snapshot([a,...demo(now)],defaults)
  assert.doesNotMatch(raw,/never-copy|private_error|sample|remaining|reset|secret/)
  const loaded=loadSettings(raw)
  assert.equal(loaded.accounts.length,1)
  assert.deepEqual(loaded.accounts[0].rows,[])
  assert.throws(()=>loadSettings('{"accounts":[{}],"prefs":{}}'))
})
test('history excludes volatile CLI identities and coalesces repeated clicks',()=>{
  const [cli,stable]=demo(now)
  assert.deepEqual(appendHistory({},stable,now),{})
  assert.deepEqual(appendHistory({},{...cli,sample:false},now),{})
  const a={...stable,sample:false}
  let h=appendHistory({},a,now)
  h=appendHistory(h,a,now+60)
  assert.equal(h[a.id].length,1)
  assert.equal(appendHistory(h,a,now+360)[a.id].length,2)
  assert.equal(appendHistory(h,a,now+31*86400)[a.id].length,1)
})

test('0.3.1 settings upgrade seamlessly fills new defaults without losing user prefs',()=>{
  const oldRaw=JSON.stringify({
    accounts:[{id:'codex',kind:'codex',label:'Work',hidden:false,focus:'codex/weekly/'}],
    prefs:{lang:'zh',theme:'dark',interval:15,mascot:true,private:false,alerts:true,recovery:false,threshold:10,history:true,pin:'codex',orb:true,tokens:true}
  })
  const loaded=loadSettings(oldRaw)
  assert.equal(loaded.accounts[0].label,'Work')
  assert.equal(loaded.accounts[0].focus,'codex/weekly/')
  assert.equal(loaded.prefs.lang,'zh')
  assert.equal(loaded.prefs.theme,'dark')
  assert.equal(loaded.prefs.interval,15)
  assert.equal(loaded.prefs.threshold,10)
  assert.equal(loaded.prefs.pin,'codex')
  assert.equal(loaded.prefs.onboarded,true)
  assert.equal(loaded.prefs.orbSize,'standard')
  assert.equal(loaded.prefs.orbSnap,true)
  assert.equal(loaded.prefs.orbDim,false)
  assert.equal(loaded.prefs.orbFullscreenHide,true)
  assert.equal(loaded.prefs.orbScroll,true)
  assert.equal(loaded.prefs.seenTip,false)
})

test('tighterWindow surfaces constrained 5h window when weekly is focused',()=>{
  const a={kind:'codex',rows:[{pool:'codex',window:'weekly',remaining:62,reset:now+86400},{pool:'codex',window:'5h',remaining:18,reset:now+2500}],focus:'codex/weekly/'}
  const main=mainReading(a)
  assert.equal(main.window,'weekly')
  const tight=tighterWindow(a,main,20)
  assert.equal(tight.window,'5h')
  assert.equal(tight.remaining,18)
  assert.equal(tighterWindow({kind:'codex',rows:[{pool:'codex',window:'weekly',remaining:50},{pool:'codex',window:'5h',remaining:80}],focus:'codex/weekly/'}, {pool:'codex',window:'weekly',remaining:50}, 20), null)
})

test('countdown and cooldown formatting respect <60s and passed reset boundaries',()=>{
  assert.match(countdown(now+30,now),/即将重置|Resetting soon/)
  assert.match(countdown(now,now),/正在确认|confirming/)
  assert.equal(countdown(now+2*86400,now),'Resets in 2d')
  assert.equal(countdown(now+2*86400+3*3600,now),'Resets in 2d 3h')
  assert.equal(countdown(now+2*3600,now),'Resets in 2h')
  assert.equal(countdown(now+2*3600+15*60,now),'Resets in 2h 15m')
  assert.equal(countdown(now+15*60,now),'Resets in 15m')
  assert.match(cooldownLeft(now+45,now),/45/)
  assert.match(cooldownLeft(now+120,now),/2/)
  assert.equal(backoff('format',1,now).blocked,true)
})

test('privacy suppresses alerts, merged low windows fire once, quiet hours cross midnight',()=>{
  const a={id:'mm',kind:'minimax',at:10,rows:[
    {pool:'general',window:'5h',remaining:25,reset:5000},
    {pool:'general',window:'weekly',remaining:25,reset:9000}
  ]}
  const next=[
    {pool:'general',window:'5h',remaining:10,reset:5000},
    {pool:'general',window:'weekly',remaining:15,reset:9000}
  ]
  assert.equal(eventFor(a,next,{...defaults,private:true},20),null)
  const ev=eventFor(a,next,{...defaults,threshold:20},20)
  assert.equal(ev.type,'low')
  assert.equal(ev.merged,2)
  assert.equal(ev.row.window,'5h')
  resetAlertBaseline([a])
  assert.equal(a.alerted.size,0)
  assert.equal(isPoolAlertMuted({mutedPools:{mm:['general']}},'mm','general'),true)
  assert.equal(eventFor(a,next,{...defaults,threshold:20,mutedPools:{mm:['general']}},20),null)
  // Quiet hours crossing midnight: 23:00 to 07:00
  const d=new Date(); d.setHours(23,30,0,0)
  assert.equal(inQuietHours({quietStart:'23:00',quietEnd:'07:00'},Math.floor(d.getTime()/1000)),true)
  d.setHours(12,0,0,0)
  assert.equal(inQuietHours({quietStart:'23:00',quietEnd:'07:00'},Math.floor(d.getTime()/1000)),false)
})

test('Q19 single-flight dedupe and 429 cooldown block manual refresh storm',()=>{
  const a={id:'mm',kind:'minimax',at:now,busy:false,rows:[{pool:'general',window:'weekly',remaining:50,reset:now+3600}]}
  a.busy=true
  // 20 rapid clicks while one request is already in flight must all be rejected by due()
  let allowed=0
  for(let i=0;i<20;i++) if(due(a,5,now,true)) allowed++
  assert.equal(allowed,0)
  a.busy=false
  Object.assign(a,backoff('limited:120',1,now))
  let duringCooldown=0
  for(let i=0;i<20;i++) if(due(a,5,now+119,true)) duringCooldown++
  assert.equal(duringCooldown,0)
  assert.equal(due(a,5,now+120,true),true)
})

test('pruneHistory sheds oldest half per account and drains cleanly to empty object',()=>{
  const pts=Array.from({length:5},(_,i)=>({at:100+i*300,values:[]}))
  const h={a:pts,b:[{at:50,values:[]}]}
  const p1=pruneHistory(h)
  assert.deepEqual(Object.keys(p1),['a'])
  assert.deepEqual(p1.a.map(x=>x.at),[1000,1300])
  const p2=pruneHistory(p1)
  assert.deepEqual(p2.a.map(x=>x.at),[1300])
  const p3=pruneHistory(p2)
  assert.deepEqual(p3,{})
})

test('tightestTrayLabel, isExpiringSoon, expiringEventFor and new preference defaults',()=>{
  const a1={id:'codex',kind:'codex',label:'',at:now,rows:[{pool:'codex',window:'weekly',remaining:54,reset:now+3600},{pool:'codex',window:'5h',remaining:18,reset:now+1800}]}
  const a2={id:'grok',kind:'grok',at:now,rows:[{pool:'supergrok',window:'weekly',remaining:67,reset:now+3600}]}
  const a3={id:'grant-1',kind:'grant',at:now,grant:{amount:'10',currency:'USD',expires:now+12*3600,at:now},rows:[{pool:'manual',window:'balance',amount:'10',currency:'USD',parts:[]}]}
  assert.equal(tightestTrayLabel([a1,a2,a3],defaults,now),'18% · 67%')
  assert.equal(tightestTrayLabel([a2],defaults,now),'')
  assert.equal(isExpiringSoon(a3,now),true)
  assert.equal(isExpiringSoon(a1,now),false)
  assert.equal(expiringEventFor(a3,defaults,now),null)
  assert.equal(expiringEventFor(a3,{...defaults,expiryAlertHours:24,private:true},now),null)
  const ev=expiringEventFor(a3,{...defaults,expiryAlertHours:24},now)
  assert.equal(ev.type,'expiring')
  assert.equal(expiringEventFor(a3,{...defaults,expiryAlertHours:24},now),null)
  // Expired grant must not fire
  const expired={...a3,alerted:new Map(),grant:{amount:'10',currency:'USD',expires:now-10,at:now-100}}
  assert.equal(expiringEventFor(expired,{...defaults,expiryAlertHours:72},now),null)
  // Preference round-trip validation
  const loaded=loadSettings(snapshot([a1],{...defaults,globalHotkeys:true,trayMode:'tightest',expiryAlertHours:72,claudeLocalTokens:true}))
  assert.equal(loaded.prefs.globalHotkeys,true)
  assert.equal(loaded.prefs.trayMode,'tightest')
  assert.equal(loaded.prefs.expiryAlertHours,72)
  assert.equal(loaded.prefs.claudeLocalTokens,true)
  const fallback=loadSettings(JSON.stringify({accounts:[],prefs:{trayMode:'bad',expiryAlertHours:99}}))
  assert.equal(fallback.prefs.trayMode,'main')
  assert.equal(fallback.prefs.expiryAlertHours,0)
})

test('SiliconFlow CN and Global providers are registered with distinct hosts and wallet mode',()=>{
  assert.equal(providers.siliconflow.name,'SiliconFlow')
  assert.equal(providers.siliconflow.wallet,true)
  assert.equal(providers.siliconflow.region,'CN')
  assert.equal(providers.siliconflow.host,'api.siliconflow.cn')
  assert.equal(providers['siliconflow-int'].name,'SiliconFlow')
  assert.equal(providers['siliconflow-int'].wallet,true)
  assert.equal(providers['siliconflow-int'].region,'Global')
  assert.equal(providers['siliconflow-int'].host,'api.siliconflow.com')
  assert.notEqual(providers.siliconflow.host,providers['siliconflow-int'].host)
})

test('quota summary checks other pools without changing the pin or leaking private readings',async()=>{
  const {view}=await import('../ui/view.js')
  const row={pool:'general',window:'5h',remaining:80,reset:now+1800,parts:[]}
  const pinned={id:'codex',kind:'codex',at:now,rows:[row]}
  const other={id:'agy',kind:'agy',at:now,label:'Work <Team>',rows:[
    {...row,pool:'Gemini',remaining:14},{...row,pool:'Claude',remaining:0}]}
  const s={page:'glance',now,accounts:[pinned,other],prefs:{...defaults,pin:'codex'}}
  const head=()=>view(s).split('class="list quick-list"')[0]
  assert.match(head(),/Work &lt;Team&gt; · Claude/)
  assert.match(head(),/0% · Resets in 30m/)
  assert.match(view({...s,page:'home'}),/quota-summary" data-do="detail" data-id="agy"/)
  assert.equal(s.prefs.pin,'codex')
  other.muted=['Claude']
  assert.match(head(),/14% · Resets in 30m/)
  other.rows[0].reset=now
  assert.match(head(),/Reset time passed/)
  assert.doesNotMatch(head(),/14%/)
  other.error='auth'
  assert.match(head(),/Sign in again/)
  s.prefs.private=true
  assert.doesNotMatch(view(s),/Work|14%|Sign in again|Resets in/)
  s.prefs.private=false
  other.hidden=true
  assert.match(head(),/No quota alerts/)
})

test('manual grant terms round-trip, exclude unknown metadata and validate local dates',()=>{
  const info={amount:'20.000002',currency:'CNY',expires:new Date(2028,1,29,23,59).getTime()/1000,
    at:now,initial:'100',source:'Studio',limits:'API only',received:'2028-02-29',cash:false}
  const id='01234567-abcd-4abc-abcd-0123456789ac'
  const saved=snapshot([grantRecord(id,'Gift',{...info,extra:'sensitive'})],defaults)
  assert.deepEqual(loadSettings(saved).accounts[0].grant,info)
  assert.doesNotMatch(saved,/sensitive/)
  for(const invalid of [{initial:'20.000001'},{initial:'2e4'},{cash:'true'},{received:'2027-02-29'},
    {received:'2028-03-01'},{source:'x'.repeat(37)},{limits:'a\nb'}]){
    assert.throws(()=>grantRecord(id,'Gift',{...info,...invalid}),/grant/)
  }
})
