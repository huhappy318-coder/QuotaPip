// Local dates are civil midnights, including 23- and 25-hour days.
const sources=['codex','grok','agy','opus','deepseek']
export function tokenKinds(accounts, prefs, windows=false) {
  const list = prefs?.claudeLogsOnly ? [] : sources.filter(kind=>(!windows||!['grok','agy'].includes(kind))&&accounts.some(a=>a.kind===kind&&!a.hidden&&!a.sample))
  if (prefs?.claudeLocalTokens === true) list.push('claude')
  return list
}

export function midnights(at, count=7) {
  const d=new Date(at*1000)
  return Array.from({length:count+1},(_,i)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+i-(count-1)).getTime()/1000)
}

export function tokenDays(range,period) {
  const count = Math.max(0, (range?.length || 8) - 1)
  const all = Array.from({length:count},(_,i)=>i)
  if(period==='thirty') return all
  if(period==='seven') return all.slice(Math.max(0, count - 7))
  if(period==='week'){
    const today=new Date(range[count-1]*1000).getDay()
    const offset=(today+6)%7
    return all.slice(Math.max(0, count - 1 - offset))
  }
  return [Number.isInteger(period)&&period>=0&&period<count?period:count-1]
}

export function dailyStats(data, kinds, range) {
  const count = Math.max(0, (range?.length || 8) - 1)
  const totals = Array.from({length:count}, (_, i) => sumUsage(data, kinds, [i]).total)
  // Q07: Complete-day average excludes today and null days; includes explicit zeros.
  const complete = totals.slice(0, Math.max(0, count - 1)).filter(n => n != null)
  const avgComplete = complete.length
    ? {value: Math.round(complete.reduce((a,b)=>a+b,0)/complete.length), days: complete.length}
    : null
  let peak = null
  for (let i = 0; i < count; i++) {
    const v = totals[i]
    if (v != null && (peak == null || v > peak.total)) {
      peak = {index: i, total: v, at: range[i]}
    }
  }
  // Yesterday same-time comparison requires ALL selected sources to report non-partial sub-day cutoffs.
  const todayTotal = count >= 1 ? totals[count - 1] : null
  const ydayFull = count >= 2 ? totals[count - 2] : null
  const hasCutoff = kinds.length > 0 && kinds.every(k => {
    const r = data?.[k]
    return r && !r.partial && (r.yesterday_same_time != null || r.days?.[count - 2] == null)
  })
  const ydayCutoffSum = hasCutoff
    ? kinds.reduce((acc, k) => acc + (data?.[k]?.yesterday_same_time ?? 0), 0)
    : null
  const yesterdayCompare = hasCutoff && kinds.some(k => data?.[k]?.yesterday_same_time != null) && todayTotal != null
    ? {
        yesterdaySameTime: ydayCutoffSum,
        todayTotal,
        deltaPct: ydayCutoffSum > 0 ? Math.round(((todayTotal - ydayCutoffSum) / ydayCutoffSum) * 100) : null,
        zeroBase: ydayCutoffSum === 0,
      }
    : {yesterdayFull: ydayFull, reason: 'unavailable'}
  return {totals, avgComplete, peak, yesterdayCompare}
}

export function csvCell(v) {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"'
  return s
}

export function buildCsvSummary(data, kinds, range) {
  const count = Math.max(0, (range?.length || 8) - 1)
  const lines = ['date,source,unit,total,input,output,cached,other,coverage']
  for (let i = 0; i < count; i++) {
    const d = new Date(range[i] * 1000)
    const date = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    for (const k of kinds) {
      const report = data?.[k]
      const item = report?.days?.[i]
      if (item == null) {
        lines.push([date, k, 'tokens', '', '', '', '', '', report?.partial ? 'partial' : 'missing'].map(csvCell).join(','))
        continue
      }
      const row = sumUsage(data,[k],[i])
      const cov = row.partial ? 'partial' : 'recorded'
      lines.push([date, k, 'tokens', row.total, row.input, row.output, row.cached, row.total==null?'':row.other, cov].map(csvCell).join(','))
    }
  }
  return lines.join('\n')
}

export function sumUsage(data,kinds,indices) {
  const result={input:0,output:0,cached:0,other:0,total:0,sources:0,partial:false}
  for(const kind of kinds){
    const report=data?.[kind]
    let seen=false
    if(report?.partial)result.partial=true
    for(const i of indices){
      const item=report?.days?.[i]
      if(item==null)continue
      const {input,output,cached,other=0}=item
      if(![input,output,cached,other].every(n=>Number.isSafeInteger(n)&&n>=0)||cached>input||
         !Number.isSafeInteger(input+output+other+result.total)){
        result.partial=true
        continue
      }
      seen=true
      result.input+=input
      result.output+=output
      if(report.cache_missing?.[i])result.cached=null
      else if(result.cached!=null)result.cached+=cached
      result.other+=other
      result.total+=input+output+other
    }
    if(seen)result.sources++
  }
  if(!result.sources)return {...result,total:null,input:null,output:null,cached:null,other:null}
  // Some CLI versions report only a total with placeholder zero splits.
  if(result.total!=null&&result.total>0&&result.other===result.total){
    result.input=null
    result.output=null
  }
  return result
}

export function compactTokens(n,zh,axis=false) {
  if(!Number.isSafeInteger(n)||n<0)return '—'
  const units=zh?[[1e4,'万'],[1e8,'亿'],[1e12,'万亿']]:[[1e3,'K'],[1e6,'M'],[1e9,'B'],[1e12,'T']]
  if(n<units[0][0])return String(n)
  for(const [i,[scale,unit]] of units.entries()){
    if(n>=units[i+1]?.[0])continue
    const digits=axis?Math.max(0,2-Math.floor(Math.log10(n/scale))):2
    const factor=10**digits
    // Round in whole tokens, then carry across the 万/亿 boundary.
    const rounded=Math.round(n/(scale/factor))/factor
    if(rounded*scale>=units[i+1]?.[0])return '1'+units[i+1][1]
    return rounded+unit
  }
}

export function mergeProjects(data, kinds) {
  const totals = new Map()
  if (!data || typeof data !== 'object' || !Array.isArray(kinds)) return []
  for (const kind of kinds) {
    const projects = data?.[kind]?.projects
    if (!projects || typeof projects !== 'object' || Array.isArray(projects)) continue
    for (const [name, entry] of Object.entries(projects)) {
      if (typeof name !== 'string' || !name.trim() || !entry || typeof entry !== 'object') continue
      const {input, output, cached = 0, other = 0} = entry
      if (![input, output, cached, other].every(n => Number.isSafeInteger(n) && n >= 0) || cached > input) continue
      const sum = input + output + other
      if (!Number.isSafeInteger(sum) || sum <= 0) continue
      const prev = totals.get(name) || 0
      if (!Number.isSafeInteger(prev + sum)) continue
      totals.set(name, prev + sum)
    }
  }
  return [...totals.entries()]
    .map(([name, total]) => ({name, total}))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .slice(0, 8)
}

export function shareLabel(value,total) {
  if(value==null||!total)return '—'
  const percent=value/total*100
  if(percent>0&&percent<.1)return '<0.1%'
  if(percent>99.9&&percent<100)return '>99.9%'
  return Number(percent.toFixed(1))+'%'
}
