import test from 'node:test'
import assert from 'node:assert/strict'
import {allowAlert,exhaustedRow,usageSpike} from '../ui/alerts.js'
import {defaults,loadSettings} from '../ui/model.js'
const now=1800000000
test('alerts suppress repeats, quiet hours and private data while keeping independent events',()=>{
  const p={...defaults,cooldown:30}
  const m=new Map()
  assert.equal(allowAlert(m,p,'budget','one',now),true)
  assert.equal(allowAlert(m,p,'budget','one',now+3600),false)
  assert.equal(allowAlert(m,p,'budget','two',now+61),false)
  assert.equal(allowAlert(m,p,'budget','two',now+1800),true)
  assert.equal(allowAlert(m,p,'exhausted','one',now),true)
  assert.equal(allowAlert(m,{...p,private:true},'auth',1,now),false)
  assert.equal(allowAlert(m,{...p,quietStart:'22:00',quietEnd:'08:00'},'auth',1,+new Date(2024,2,1,23)/1000),false)
  assert.equal(allowAlert(m,p,'auth',1,now),true)
})
test('zero crossings need the same active pool and respect per-account mutes',()=>{
  const row={remaining:1,pool:'a',window:'5h',reset:now+100}
  const a={id:'codex',kind:'codex',at:now-60,rows:[row]}
  const hit=(patch={},prefs={})=>exhaustedRow(a,[{...row,remaining:0,...patch}],{exhaustion:true,...prefs},now)
  assert.equal(hit().remaining,0)
  for(const patch of [{reset:null},{pool:'b'},{remaining:null},{reset:now+200}])assert.equal(hit(patch),null)
  assert.equal(hit({},{mutedPools:{codex:['a']}}),null)
  assert.equal(hit({},{exhaustion:false}),null)
})
test('unusual usage excludes partial days and insufficient history',()=>{
  const days=[1,1,1,1,null,null,4].map(n=>n?{input:n,output:0,cached:0}:null)
  const m={range:Array(8),data:{codex:{days}}}
  assert.ok(usageSpike(m,3))
  m.data.codex.partial=true
  assert.ok(!usageSpike(m,3))
  m.data.codex.partial=false
  days[1]=null
  assert.ok(!usageSpike(m,3))
})
