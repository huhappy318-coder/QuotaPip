import {sumUsage,midnights} from './tokens.js'
import {keyOf,providers} from './model.js'

export function dateText(at) {
  const d = new Date(at * 1000)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function parseDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''))
  if (!m) return null
  const [y, mo, d] = m.slice(1).map(Number)
  const date = new Date(y, mo - 1, d)
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null
  return date.getTime() / 1000
}

// Resolve a stats preset (or a custom start/end) to day indices inside the
// loaded token range. Ranges reaching before the loaded data are reported
// as partial; the UI must say so instead of silently truncating.
export function resolveStatsRange(range, preset, custom = {}) {
  const count = Math.max(0, (range?.length || 1) - 1)
  if (!count) return {indices: [], partial: true, invalid: true}
  const all = Array.from({length: count}, (_, i) => i)
  const today = new Date(range[count - 1] * 1000)
  const done = (indices, partial = false, extra = {}) => ({indices, partial: !!partial, invalid: false, ...extra})
  switch (preset) {
    case 'today':
      return done([count - 1])
    case 'yesterday':
      return done(count >= 2 ? [count - 2] : [], count < 2)
    case 'thirty':
      return done(all.slice(-30), count < 30)
    case 'week': {
      const offset = (today.getDay() + 6) % 7
      const start = count - 1 - offset
      return done(all.slice(Math.max(0, start)), start < 0)
    }
    case 'month': {
      const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime() / 1000
      return done(all.filter(i => range[i] >= monthStart), range[0] > monthStart)
    }
    case 'previous': {
      const currStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime() / 1000
      const prevStart = new Date(today.getFullYear(), today.getMonth() - 1, 1).getTime() / 1000
      const daysInPrev = new Date(today.getFullYear(), today.getMonth(), 0).getDate()
      const indices = all.filter(i => range[i] >= prevStart && range[i] < currStart)
      return done(indices, indices.length < daysInPrev)
    }
    case 'custom': {
      const startText = custom.start
      const endText = custom.end
      const startSec = parseDay(startText), endSec = parseDay(endText)
      if (startSec == null || endSec == null || endSec < startSec) {
        return {indices: [], partial: true, invalid: true, requestedStart: startText, requestedEnd: endText}
      }
      // Rounding absorbs 23/25-hour DST days.
      const requestedDays = Math.round((endSec - startSec) / 86400) + 1
      const indices = all.filter(i => range[i] >= startSec && range[i] <= endSec)
      return done(indices, startSec < range[0] || endSec > range[count - 1] || indices.length < requestedDays,
        {requestedStart: startText, requestedEnd: endText})
    }
    case 'seven': return done(all.slice(-7), count < 7)
    default: return {indices:[],invalid:true,partial:true}
  }
}

// The equal-length period immediately before a contiguous selection.
// Shorter than the selection when the loaded range starts mid-period.
export function previousIndices(indices) {
  if (!Array.isArray(indices) || !indices.length) return []
  const start = indices[0], len = indices.length
  return Array.from({length: len}, (_, i) => start - len + i).filter(i => i >= 0)
}

export function compareUsage(current, previous) {
  if (current?.total == null || previous?.total == null) return {available: false, reason: 'missing'}
  const delta = current.total - previous.total
  if (previous.total === 0) return {available: false, zeroBase: true, delta, pct: null}
  return {available: true, delta, pct: Math.round(delta / previous.total * 100), previousTotal: previous.total}
}

const valid=n=>Number.isSafeInteger(n)&&n>=0
const fields=['total','input','output','cached','cacheWrite','other','events']
const totalOf=row=>row.input+row.output+(row.other??0)
const validRow=row=>row&&[row.input,row.output,row.cached,row.other??0,totalOf(row)].every(valid)&&row.cached<=row.input
const metrics=row=>Object.fromEntries(fields.map(k=>[k,valid(row[k])?row[k]:null]))

export function statsRange(range,period,start,end){
  const r=resolveStatsRange(range,period,{start,end})
  return r.invalid||r.partial?[]:r.indices
}

// Daily counts come directly from deduplicated native totals. A breakdown
// partitions those same rows; it is never added on top of the daily total.
export function usageSummary(data,indices,filters={}){
  const days=new Set(indices)
  const grouped=!!(filters.tool||filters.project||filters.model)
  const kinds=Object.keys(data||{}).filter(k=>!filters.source||filters.source===k)
  const facets=[]
  const selected={}
  let incomplete=false,partial=false
  for(const k of kinds){
    const report=data[k]
    if(!report||!Array.isArray(report.days)){partial=true;continue}
    partial||=!!report.partial
    incomplete||=!!report.facet_partial
    const byDay=[],missing=[]
    for(const entry of report.facets||[]){
      if(!days.has(entry.day))continue
      if(!validRow(entry)){incomplete=true;continue}
      if(['tool','model','project'].some(dim=>filters[dim]&&filters[dim]!==entry[dim]))continue
      if(entry.cache_read_known===false)missing[entry.day]=true
      const row=byDay[entry.day]??={input:0,output:0,cached:0,other:0}
      for(const name of Object.keys(row))row[name]+=entry[name]??0
      facets.push(entry)
    }
    selected[k]={days:grouped?byDay:report.days,partial:report.partial,cache_missing:grouped?missing:report.cache_missing}
  }
  const sum=ix=>sumUsage(selected,kinds,ix)
  const full=sum([...days])
  const facetTotals=new Map()
  for(const f of facets){
    const v=facetTotals.get(f.day)??{events:0,cacheWrite:0,total:0}
    v.total+=totalOf(f)
    v.events=v.events!=null&&valid(f.events)?v.events+f.events:null
    v.cacheWrite=v.cacheWrite!=null&&valid(f.cacheWrite)&&f.cacheWrite<=f.input?v.cacheWrite+f.cacheWrite:null
    facetTotals.set(f.day,v)
  }
  const daily=[...days].map(day=>{
    const d=sum([day]),facet=facetTotals.get(day)
    if(d.total==null)return {day,...metrics({})}
    const match=facet?.total===d.total
    if(!match)incomplete=true
    return {day,...metrics({...d,...(match?facet:{})})}
  })
  const completeDays=daily.filter(d=>d.total!=null)
  const sumExtra=k=>incomplete||!completeDays.length||completeDays.some(d=>d[k]==null)?null:completeDays.reduce((n,d)=>n+d[k],0)
  const result=metrics(full.total==null?{}:{...full,events:sumExtra('events'),cacheWrite:sumExtra('cacheWrite')})
  const ranked=key=>{
    const byName=new Map()
    for(const f of facets){
      if(!f[key])continue
      byName.set(f[key],(byName.get(f[key])||0)+totalOf(f))
    }
    return [...byName].map(([name,total])=>({name,total})).sort((a,b)=>b.total-a.total)
  }
  return {...result,daily,models:ranked('model'),projects:ranked('project'),tools:ranked('tool'),
    days:completeDays.length,partial:partial||full.partial||(grouped&&incomplete),breakdownPartial:incomplete,
    average:completeDays.length?Math.round(full.total/completeDays.length):null}
}

export function statsContext(s,period=s.statsPeriod||'seven'){
  const filters=s.statsFilters||{}
  const range=s.meter?.range?.length===63?s.meter.range:midnights(s.now,62)
  const data=s.meter?.range?.length===63?s.meter.data:null
  const indices=statsRange(range,period,s.statsStart,s.statsEnd)
  const current=usageSummary(data,indices,filters)
  const previous=previousIndices(indices)
  const prior=usageSummary(data,previous,filters)
  const comparable=indices.length&&indices.length===previous.length&&current.days===indices.length&&prior.days===indices.length&&!current.partial&&!prior.partial
  const change=comparable?compareUsage(current,prior):{available:false}
  return {period,filters,range,indices,data,current,change,stale:!!s.meter?.failed}
}

// Only export allowlisted dates and numeric aggregates, excluding project,
// credential, account and path fields even in JSON. Unknown stays blank/null.
export function exportUsage(summary,format,range=[]){
  const rows=summary.daily.map(d=>({date:range[d.day]?dateText(range[d.day]):null,...metrics(d)}))
  const coverage=summary.partial?'partial':'local'
  if(format==='json')return JSON.stringify({schemaVersion:1,coverage,unit:'tokens',...metrics(summary),days:rows},null,2)
  if(format!=='csv')throw new Error('format')
  return ['date,'+fields.join(',')+',coverage',...rows.map(row=>[row.date,...fields.map(k=>row[k]),coverage].join(','))].join('\n')
}

// A wallet decrease is not a bill. Only use provider-reported cumulative
// spend, without joining across a currency change, reset or missing sample.
export function reportedSpend(a,row,history,range,indices){
  if(!providers[a.kind]?.wallet||!row?.currency||!indices.length)return null
  const key=keyOf(row)
  const values=[]
  for(const p of history?.[a.id]||[]){
    const v=p.values?.find(r=>r.key===key)
    const n=v?.spent??(row.pool==='usage'?v?.amount:null)
    if(n==null||!/^\d+(\.\d+)?$/.test(String(n)))continue
    if(p.at<range[indices[0]]||p.at>=range[indices.at(-1)+1])continue
    values.push({at:p.at,value:Number(n)})
  }
  if(values.length<2)return null
  const daily=new Map()
  let total=0
  for(let i=1;i<values.length;i++){
    const delta=values[i].value-values[i-1].value
    if(!Number.isFinite(delta)||delta<0||values[i].at<=values[i-1].at)return null
    total+=delta
    const day=dateText(values[i].at)
    daily.set(day,(daily.get(day)||0)+delta)
  }
  return {currency:row.currency,total:Number(total.toFixed(6)),from:values[0].at,to:values.at(-1).at,daily:[...daily].map(([date,amount])=>({date,amount:Number(amount.toFixed(6))}))}
}
