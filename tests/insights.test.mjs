import test from 'node:test'
import assert from 'node:assert/strict'
import {statsRange,usageSummary,statsContext,reportedSpend,exportUsage,dateText} from '../ui/insights.js'
import {midnights,buildCsvSummary} from '../ui/tokens.js'
import {appendHistory,keyOf} from '../ui/model.js'

const now=new Date(2024,2,4,13).getTime()/1000
const range=midnights(now,62)
test('local calendar periods include leap day, reject partial and invalid custom ranges',()=>{
  assert.deepEqual(statsRange(range,'today'),[61])
  assert.deepEqual(statsRange(range,'yesterday'),[60])
  assert.deepEqual(statsRange(range,'week'),[61])
  const feb=statsRange(range,'previous')
  assert.equal(feb.length,29)
  assert.equal(dateText(range[feb.at(-1)]),'2024-02-29')
  assert.deepEqual(statsRange(range,'month'),[58,59,60,61])
  assert.equal(statsRange(range,'thirty').length,30)
  assert.equal(statsRange(range,'seven').length,7)
  assert.deepEqual(statsRange(range,'custom','2024-02-29','2024-03-01'),[57,58])
  for(const bounds of [['2024-02-30','2024-03-01'],['2024-01-01','2024-03-01'],['2024-03-03','2024-03-01'],['2024-03-04','2024-03-05']])
    assert.deepEqual(statsRange(range,'custom',...bounds),[])
})
test('respect civil days in both daylight saving transitions',()=>{
  const old=process.env.TZ
  try{
    process.env.TZ='America/New_York'
    for(const [month,day,length] of [[2,10,23],[10,3,25]]){
      const dates=midnights(+new Date(2024,month,day+1)/1000,62)
      assert.equal(dates[61]-dates[60],length*3600)
      assert.equal(statsRange(dates,'custom',dateText(dates[59]),dateText(dates[61])).length,3)
    }
  }finally{if(old)process.env.TZ=old;else delete process.env.TZ}
})
const count={input:60,output:25,other:3,cached:25}
const record={...count,day:0,events:2,cacheWrite:3,tool:'codex',model:'GPT',project:'=private-name'}
const data={codex:{days:[count,null],facets:[record]}}
test('facets partition counters, never double-count cache and never disclose project names',()=>{
  const s=usageSummary(data,[0,1])
  assert.equal(s.total,88)
  assert.equal(s.average,88)
  assert.equal(s.events,2)
  assert.equal(s.cached,25)
  assert.equal(s.cacheWrite,3)
  assert.equal(s.daily[1].total,null)
  assert.equal(s.projects[0].total,88)
  assert.equal(usageSummary(data,[0],{model:'GPT',tool:'codex',project:record.project}).total,88)
  for(const f of [{source:'other'},{model:'other'},{project:'other'},{tool:'other'}])assert.equal(usageSummary(data,[0],f).total,null)
  for(const format of ['json','csv'])assert.doesNotMatch(exportUsage(s,format,range),/private-name|codex|GPT/)
  assert.equal(JSON.parse(exportUsage(s,'json',range)).days[1].total,null)
  assert.equal(exportUsage(s,'csv',range).split('\n').length,3)
  assert.equal(usageSummary({codex:{days:[count]}},[0]).cacheWrite,null)
  assert.equal(usageSummary({codex:{days:[null]}},[0]).input,null)
  assert.equal(usageSummary({codex:{days:[count],facets:[record],facet_partial:true}},[0],{model:'GPT'}).partial,true)
})
test('compare equal periods only if both periods contain complete recorded days',()=>{
  const days=Array(62).fill(count)
  const ctx=()=>statsContext({now,meter:{data:{codex:{days}},range}})
  assert.equal(ctx().change.pct,0)
  days[52]=null
  assert.equal(ctx().change.available,false)
})
test('only provider reported spend differences count, never cash decreases or resets',()=>{
  const row={pool:'keyBudget',window:'balance',currency:'USD',amount:'10',parts:[['spent','1.15']]}
  const a={id:'id',kind:'openrouter',rows:[row]}
  let history=appendHistory({},a,now-1800)
  row.amount='2'
  row.parts=[['spent','1.35']]
  history=appendHistory(history,a,now)
  const value=reportedSpend(a,row,history,range,[61])
  assert.equal(value?.total,0.2)
  assert.equal(value?.currency,'USD')
  assert.equal(reportedSpend(a,{...row,currency:'CNY'},history,range,[61]),null)
  history.id.at(-1).values[0].spent='0.01'
  assert.equal(reportedSpend(a,row,history,range,[61]),null)
  const cash={...row,pool:'wallet'}
  assert.equal(reportedSpend(a,cash,{id:[1,2].map(i=>({at:now-600+i,values:[{key:keyOf(cash),amount:''+(10-i)}]}))},range,[61]),null)
})

test('a total-only event contributes once with unknown input and output in every export',()=>{
  const item={input:0,output:0,cached:0,other:47}
  const raw={codex:{days:[item],cache_missing:[true],facets:[{...item,cache_read_known:false,day:0,events:1,tool:'codex'}]}}
  for(const filter of [{},{tool:'codex'}]){
    const s=usageSummary(raw,[0],filter)
    assert.equal(s.total,47)
    assert.equal(s.other,47)
    assert.equal(s.input,null)
    assert.equal(s.output,null)
    assert.equal(JSON.parse(exportUsage(s,'json',range)).days[0].output,null)
    assert.deepEqual(exportUsage(s,'csv',range).split('\n')[1].split(',').slice(1,5),['47','','',''])
  }
  assert.deepEqual(buildCsvSummary(raw,['codex'],range.slice(0,2)).split('\n')[1].split(',').slice(3,8),['47','','','','47'])
  assert.equal(usageSummary({codex:{days:[{...item,other:0}]}},[0]).input,0)
  const invalid={codex:{days:[{...item,input:-1}]}}
  assert.match(buildCsvSummary(invalid,['codex'],range.slice(0,2)),/,tokens,,,,,,partial$/)
})
test('cache values that are not reported remain unknown in totals, filtered views and exports',()=>{
  const item={...count,cached:0}
  const mixed={codex:{days:[item,item],cache_missing:[true,false],facets:[
    {...record,cached:0,cache_read_known:false,cacheWrite:null},
    {...record,day:1,cached:0,cache_read_known:true,cacheWrite:0}
  ]}}
  for(const filter of [{},{tool:'codex'}]){
    const aggregate=usageSummary(mixed,[0,1],filter)
    assert.equal(aggregate.total,176)
    assert.equal(aggregate.cached,null)
    assert.equal(aggregate.cacheWrite,null)
    assert.equal(aggregate.daily[1].cached,0)
    assert.equal(aggregate.daily[1].cacheWrite,0)
    assert.equal(JSON.parse(exportUsage(aggregate,'json',range)).days[0].cached,null)
  }
})
