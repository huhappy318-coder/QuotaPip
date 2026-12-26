import {providers,keyOf,inQuietHours,isPoolAlertMuted} from './model.js'
import {sumUsage} from './tokens.js'

// Event IDs describe a cycle or condition. Cooldown applies even if repeated
// measurements fluctuate into and out of that condition.
export function allowAlert(seen,prefs,key,event,at){
  if(prefs.private||inQuietHours(prefs,at))return false
  const last=seen.get(key)
  if(last&&(last.event===event||at-last.at<(prefs.cooldown??60)*60))return false
  if(seen.size>=512&&!seen.has(key))seen.delete(seen.keys().next().value)
  seen.set(key,{event,at})
  return true
}

export function exhaustedRow(a,rows,prefs,at){
  if(!prefs.exhaustion||prefs.private||a.error||a.hidden||a.sample||!a.at||a.grant||a.kind==='opus')return null
  for(const r of rows){
    if(a.muted?.includes(r.pool)||isPoolAlertMuted(prefs,a.id,r.pool)||r.reset&&r.reset<=at)continue
    const prior=a.rows.find(v=>keyOf(v)===keyOf(r))
    if(!prior||prior.reset!==r.reset||providers[a.kind].cli&&!r.reset)continue
    if(r.remaining===0&&prior.remaining>0)return r
    if(['wallet','keyBudget'].includes(r.pool)&&Number(prior.amount)>0&&r.amount!=null&&Number(r.amount)<=0)return r
  }
  return null
}

// Local activity is a proxy for unusual usage, never treated as a bill.
export function usageSpike(meter,multiple){
  if(!meter?.data||meter.failed||meter.range?.length<8)return false
  const kinds=Object.keys(meter.data)
  if(!kinds.length||kinds.some(k=>meter.data[k].partial))return false
  const today=meter.range.length-2
  const daily=i=>sumUsage(meter.data,kinds,[i]).total
  const prior=Array.from({length:6},(_,i)=>daily(today-i-1)).filter(v=>v!=null)
  const avg=prior.reduce((a,b)=>a+b,0)/prior.length
  return prior.length>=4&&avg>0&&daily(today)>=avg*multiple
}
