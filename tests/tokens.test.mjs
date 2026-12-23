import test from 'node:test'
import assert from 'node:assert/strict'
import {tokenKinds,midnights,tokenDays,sumUsage,dailyStats,csvCell,buildCsvSummary,compactTokens,shareLabel,mergeProjects} from '../ui/tokens.js'
import {tokenPage,glancePlot} from '../ui/meter.js'

test('the charts distinguish a reported zero, absent days and paused usage',()=>{
  const at=1700000000
  const days=Array(7).fill(null)
  const s={mac:true,prefs:{tokens:true},accounts:[{kind:'codex'}],meter:{at,range:midnights(at),data:{codex:{days}}}}
  assert.equal(glancePlot(s),'')
  assert.equal(tokenPage(s).match(/class="tb-miss"/g).length,7)
  days[6]={input:0,output:0,cached:0}
  const html=tokenPage(s)
  assert.equal(html.match(/class="tb-miss"/g).length,6)
  assert.match(html,/class="tb-zero"/)
  assert.match(html,/<strong>0<\/strong>/)
  assert.doesNotMatch(html,/class="arc |NaN|Infinity/)
  s.prefs.private=true
  assert.equal(glancePlot(s),'')
  assert.doesNotMatch(tokenPage(s),/tb-chart|share-wheel|token-amount/)
})

test('Chinese token units promote after rounding and keep small counts distinct from missing data',()=>{
  for(const [n,text] of [[0,'0'],[9999,'9999'],[10000,'1万'],[10001,'1万'],[10050,'1.01万'],
    [1085574,'108.56万'],[99994999,'9999.5万'],[99999949,'9999.99万'],[99999950,'1亿'],
    [100000000,'1亿'],[1930750000,'19.31亿'],[1e12,'1万亿'],[null,'—'],[-1,'—']]){
    assert.equal(compactTokens(n,true),text)
  }
  assert.equal(compactTokens(128100000,true,true),'1.28亿')
  assert.equal(compactTokens(99999999,true,true),'1亿')
  assert.equal(shareLabel(1,12000),'<0.1%')
  assert.equal(shareLabel(11999,12000),'>99.9%')
  assert.equal(shareLabel(0,12000),'0%')
  assert.equal(shareLabel(null,12000),'—')
  assert.equal(shareLabel(0,0),'—')
})

test('local calendar respects Monday and both DST transitions',()=>{
  const old=process.env.TZ
  process.env.TZ='America/New_York'
  try{
    const spring=midnights(new Date(2026,2,9,11).getTime()/1000)
    assert.equal(spring[6]-spring[5],23*3600)
    assert.deepEqual(tokenDays(spring,'week'),[6])
    const fall=midnights(new Date(2026,10,1,15).getTime()/1000)
    assert.equal(fall[7]-fall[6],25*3600)
    assert.deepEqual(tokenDays(fall,'week'),[0,1,2,3,4,5,6])
    assert.equal(tokenDays(spring,'seven').length,7)
    assert.deepEqual(tokenDays(fall,0),[0])
    assert.deepEqual(tokenDays(spring,'today'),[6])
  }finally{if(old===undefined)delete process.env.TZ;else process.env.TZ=old}
})

test('cached reads are part of input, unknown splits are counted once',()=>{
  const data={codex:{days:[{input:55,output:10,cached:40,other:7}]},grok:{days:[{input:15,output:9,cached:2}]}}
  assert.deepEqual(sumUsage(data,['codex','grok','deepseek'],[0,1]),
    {input:70,output:19,cached:42,other:7,total:96,sources:2,partial:false})
  assert.equal(sumUsage(data,['codex'],[1]).total,null)
  assert.equal(sumUsage({grok:{days:[{input:0,output:0,cached:0}]}},['grok'],[0]).total,0)
  for(const input of [-1,undefined,12.5,NaN,Number.MAX_SAFE_INTEGER]){
    const r=sumUsage({a:{days:[{input,output:3,cached:123}]}},['a'],[0])
    assert.equal(r.partial,true)
    assert.equal(r.total,null)
  }
})
test('no double counting repeated accounts, hidden, sample or manual providers',()=>{
  assert.deepEqual(tokenKinds([{kind:'deepseek'},{kind:'deepseek'},{kind:'agy',hidden:true},
    {kind:'grant'},{kind:'grok',sample:true},{kind:'codex'}]),['codex','deepseek'])
  assert.deepEqual(tokenKinds([{kind:'codex'}],{claudeLocalTokens:true}),['codex','claude'])
  assert.deepEqual(tokenKinds([{kind:'codex'}],{claudeLocalTokens:false}),['codex'])
  assert.equal(compactTokens(124018,true),'12.4万')
  assert.equal(compactTokens(523601234,true),'5.24亿')
  assert.equal(compactTokens(123400000,false),'123.4M')
  assert.equal(compactTokens(null,true),'—')
})

test('30-day midnights, complete-day average (Q07), yesterday compare, and formula-safe CSV (Q29)',()=>{
  const at=1700000000
  const r30=midnights(at,30)
  const r7=midnights(at,7)
  assert.equal(r30.length,31)
  assert.equal(r7.length,8)
  assert.deepEqual(r30.slice(23),r7)
  assert.equal(tokenDays(r30,'thirty').length,30)
  assert.equal(tokenDays(r30,'seven').length,7)

  // Q07: 4 days -> 100, 0, null, today 60 => avgComplete = 50 over 2 days
  const r4=midnights(at,4)
  const data={codex:{days:[
    {input:90,output:10,cached:0},
    {input:0,output:0,cached:0},
    null,
    {input:50,output:10,cached:0}
  ],partial:false,yesterday_same_time:null}}
  const stats=dailyStats(data,['codex'],r4)
  assert.deepEqual(stats.avgComplete,{value:50,days:2})
  assert.equal(stats.peak.total,100)
  assert.equal(stats.yesterdayCompare.reason,'unavailable')

  // Q29: CSV formula injection neutralization
  assert.equal(csvCell('=SUM(A1:A2)'),"'=SUM(A1:A2)")
  assert.equal(csvCell('+123'),"'+123")
  assert.equal(csvCell('-foo'),"'-foo")
  assert.equal(csvCell('@cmd'),"'@cmd")
  const csv=buildCsvSummary(data,['codex'],r4)
  assert.match(csv,/^date,source,unit,total,input,output,cached,other,coverage/)
  assert.match(csv,/,codex,tokens,100,90,10,0,0,recorded/)
  assert.match(csv,/,codex,tokens,,,,,,missing/)
})

test('mergeProjects aggregates across sources, sorts descending, caps at 8, and skips invalid entries',()=>{
  assert.deepEqual(mergeProjects(null,['codex']),[])
  assert.deepEqual(mergeProjects({codex:{days:[]}},['codex']),[])
  const data={
    codex:{projects:{
      alpha:{input:100,output:20,cached:50,other:0},
      beta:{input:300,output:50,cached:0},
      p3:{input:10,output:0,cached:0},
      p4:{input:20,output:0,cached:0},
      p5:{input:30,output:0,cached:0},
      p6:{input:40,output:0,cached:0},
      p7:{input:50,output:0,cached:0},
      p8:{input:60,output:0,cached:0},
      p9:{input:70,output:0,cached:0},
      p10:{input:80,output:0,cached:0},
      badNeg:{input:-5,output:10,cached:0},
      badInf:{input:Infinity,output:1,cached:0},
      badNaN:{input:NaN,output:1,cached:0},
      badZero:{input:0,output:0,cached:0},
      badCache:{input:10,output:5,cached:99},
      '   ':{input:999,output:0,cached:0}
    }},
    claude:{projects:{
      alpha:{input:200,output:10,cached:100,other:5},
      gamma:{input:15,output:5,cached:0}
    }}
  }
  const merged=mergeProjects(data,['codex','claude','missing'])
  assert.equal(merged.length,8)
  assert.deepEqual(merged[0],{name:'beta',total:350})
  assert.deepEqual(merged[1],{name:'alpha',total:335})
  assert.deepEqual(merged[2],{name:'p10',total:80})
  assert.deepEqual(merged[7],{name:'p5',total:30})
  assert.ok(!merged.some(p=>p.name==='badNeg'||p.name==='badInf'||p.name==='badNaN'||p.name==='badZero'||p.name==='badCache'))
})
