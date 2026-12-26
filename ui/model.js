export const providers = {
  grant: {name:'Credit', manual:true},
  codex: {name: 'Codex', cli: true},
  grok: {name: 'SuperGrok', cli: true},
  opus: {name: 'Opus 5.5', offer: true},
  agy: {name: 'Antigravity', cli: true},
  minimax: {name: 'MiniMax', host: 'api.minimax.cn', region: 'CN'},
  'minimax-int': {name: 'MiniMax', host: 'api.minimax.io', region: 'Global'},
  deepseek: {name: 'DeepSeek', wallet: true, host: 'api.deepseek.com'},
  kimi: {name: 'Kimi', wallet: true, host: 'api.moonshot.cn', region: 'CN'},
  'kimi-int': {name: 'Kimi', wallet: true, host: 'api.moonshot.ai', region: 'Global'},
  openrouter: {name: 'OpenRouter', wallet: true, host: 'openrouter.ai'},
  siliconflow: {name: 'SiliconFlow', wallet: true, host: 'api.siliconflow.cn', region: 'CN'},
  'siliconflow-int': {name: 'SiliconFlow', wallet: true, host: 'api.siliconflow.com', region: 'Global'}
}

export const defaults = {
  lang: 'system', theme: 'system', interval: 5, mascot: true, private: false,
  alerts: false, recovery: false, threshold: 20, history: false, pin: null, orb: true, tokens: null,
  onboarded: false, seenTip: false, animation: true,
  exhaustion:false, forecastAlert:false, budgetAlert:false, spikeAlert:false, authAlert:false,
  cooldown:60, spikeMultiple:3,
  orbSize: 'standard', orbSnap: true, orbDim: false, orbFullscreenHide: true, orbScroll: true,
  quietStart: '', quietEnd: '', mutedPools: {},
  globalHotkeys: false, trayMode: 'main', expiryAlertHours: 0, claudeLocalTokens: false, claudeLogsOnly: false, sort: 'urgent', budgets: []
}

export function primary(accounts, pin) {
  return accounts.find(a => !a.hidden && a.id === pin) || accounts.find(a => !a.hidden)
}

export function cyclePin(accounts, pin, step) {
  const visible=accounts.filter(a=>!a.hidden)
  if(!visible.length)return null
  const current=visible.indexOf(primary(visible,pin))
  return visible[(current+step+visible.length)%visible.length].id
}

// Enrollment receives account IDs only. Do not overwrite existing labels or visibility.
export function enroll(accounts,links) {
  if(!links||!['opus','deepseek'].every(k=>typeof links[k]==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(links[k]))||links.opus===links.deepseek)throw new Error('storage')
  const next=[...accounts]
  for(const kind of ['codex','grok','opus','deepseek','agy']){
    const id=providers[kind].cli?kind:links[kind]
    if(next.some(a=>a.id===id))continue
    next.push({kind,id,label:uniqueLabel(next,kind,''),rows:[]})
  }
  return next
}

export function uniqueLabel(accounts,kind,label,except) {
  const used=new Set(accounts.filter(a=>a.kind===kind && a!==except).map(a=>a.label))
  if(!used.has(label))return label
  for(let n=2; ;n++){
    const suffix=(label?' ':'')+'#'+n
    const next=label.slice(0,36-suffix.length).trimEnd()+suffix
    if(!used.has(next))return next
  }
}

export function visibleReadings(account) {
  return (account?.rows || []).filter(row=>!account.muted?.includes(row.pool))
}

export function mainReading(account) {
  const rows = visibleReadings(account)
  const limited = rows.filter(row => row.remaining != null)
  return limited.find(row => keyOf(row) === account.focus)
    || [...limited].sort((a,b) => a.remaining - b.remaining)[0] || rows[0]
}

// Returns another visible window in the same pool that is tighter or exhausted compared to `main`.
export function tighterWindow(account, main, threshold=20) {
  if (!account || !main || main.remaining == null) return null
  const pool = main.pool
  const siblings = visibleReadings(account).filter(r => r !== main && r.pool === pool && r.remaining != null)
  if (!siblings.length) return null
  const tightest = [...siblings].sort((a,b) => a.remaining - b.remaining)[0]
  if (tightest.remaining === 0 || tightest.remaining < main.remaining || (tightest.remaining <= threshold && main.remaining > threshold)) {
    return tightest
  }
  return null
}

export function keyOf(row) {
  return [row.pool, row.window, row.currency || ''].join('/')
}

export function stale(account, interval, now, reading=mainReading(account)) {
  if (account.error) return account.error
  if (!account.at || !account.rows?.length) return 'empty'
  if (!reading) return 'muted'
  if (account.kind==='grant') return account.grant.expires && account.grant.expires<=now ? 'expired':''
  if (reading.window==='expiry'&&reading.reset&&reading.reset<=now)return 'expired'
  if (account.rows.some(row => row.pool===reading?.pool && row.reset && row.reset <= now)) return 'pending'
  if (now - account.at >= (interval ? interval * 120 : 1800) || now < account.at - 60) return 'old'
  return ''
}

export function stateOf(a, prefs, now) {
  if (stale(a, prefs.interval, now)) return 'old'
  const row = mainReading(a)
  if (row.available === false || row.remaining === 0) return 'empty'
  if (row.remaining != null && row.remaining <= prefs.threshold) return 'low'
  return 'full'
}

export function backoff(raw, failures, now) {
  const [error, delay] = String(raw).split(':')
  const blocked = ['auth','denied','vault','missing','invalid','redirect','unsupported','format'].includes(error)
  const base = error === 'limited' ? Math.max(60, Number(delay) || 300)
    : Math.min(3600, 60 * 2 ** Math.min(6, Math.max(0, failures - 1)))
  return {error, blocked, retry: blocked ? null : now + base}
}

export function due(a, interval, now, manual = false) {
  if (a.busy || a.removing || a.hidden || a.kind==='grant') return false
  if (a.error === 'limited' && now < a.retry) return false
  if (manual) return true
  if (!interval || a.blocked) return false
  if (a.retry) return now >= a.retry
  return !a.at || now - a.at >= interval*60 ||
    a.rows.some(r => r.reset && r.reset <= now && r.reset > a.at)
}

export function inQuietHours(prefs, now) {
  const {quietStart, quietEnd} = prefs || {}
  if (!/^\d{2}:\d{2}$/.test(quietStart || '') || !/^\d{2}:\d{2}$/.test(quietEnd || '') || quietStart === quietEnd) return false
  const d = new Date(now * 1000)
  const cur = d.getHours() * 60 + d.getMinutes()
  const [sh, sm] = quietStart.split(':').map(Number)
  const [eh, em] = quietEnd.split(':').map(Number)
  const s = sh * 60 + sm, e = eh * 60 + em
  return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e)
}

export function isPoolAlertMuted(prefs, accountId, pool) {
  const list = prefs?.mutedPools?.[accountId]
  return Array.isArray(list) && list.includes(pool)
}

export function eventFor(a, next, prefs, now) {
  if (a.hidden || a.sample || !a.at || !a.rows?.length || a.error || prefs.private) return null
  const cli = providers[a.kind].cli
  let restored = null
  const lows = []
  for (const row of next) {
    if (row.remaining == null || a.muted?.includes(row.pool) || isPoolAlertMuted(prefs, a.id, row.pool)) continue
    const prev = a.rows.find(item => keyOf(item) === keyOf(row))
    if (!prev || prev.remaining == null || (row.reset && row.reset <= now)) continue
    // A CLI can change identity. Never infer a reset or connect two unrelated CLI windows.
    if (!cli && prev.reset && prev.reset <= now && row.reset > now && prev.remaining <= prefs.threshold && row.remaining > prefs.threshold) {
      if (!restored) restored = row
      continue
    }
    if (cli && !row.reset) continue
    if (prev.reset === row.reset && prev.remaining > prefs.threshold && row.remaining <= prefs.threshold) {
      const k = keyOf(row)
      a.alerted ||= new Map()
      if (a.alerted.has(k) && a.alerted.get(k) === row.reset) continue
      a.alerted.set(k, row.reset)
      lows.push(row)
    }
  }
  if (lows.length) {
    // Merge multiple low windows in a single refresh; highlight the tightest one.
    lows.sort((x,y) => x.remaining - y.remaining)
    return {type:'low', row: lows[0], merged: lows.length}
  }
  if (restored) return {type:'restored', row: restored}
  return null
}

// Re-arm alert baseline after exiting privacy mode without firing stale alerts.
export function resetAlertBaseline(accounts) {
  for (const a of accounts) {
    if (a.alerted instanceof Map) a.alerted.clear()
  }
}

export function isExpiringSoon(account, now, windowSec=72*3600) {
  const exp = account?.grant?.expires ?? account?.rows?.find(r => r.window === 'expiry' && r.reset)?.reset
  return !!(exp && exp > now && exp - now <= windowSec)
}

export function expiringEventFor(account, prefs, now) {
  if (!prefs?.expiryAlertHours || prefs.private || account?.hidden || account?.sample || inQuietHours(prefs, now)) {
    return null
  }
  const exp = account.grant?.expires ?? account.rows?.find(r => r.window === 'expiry' && r.reset)?.reset
  if (!exp || exp <= now || exp - now > prefs.expiryAlertHours * 3600) return null
  if (!(account.alerted instanceof Map)) account.alerted = new Map()
  const key = `expiry:${exp}`
  if (account.alerted.has(key)) return null
  account.alerted.set(key, true)
  return {type: 'expiring', expires: exp, remainingSec: exp - now}
}

export function tightestTrayLabel(accounts, prefs, now) {
  const pools = []
  for (const a of accounts) {
    if (a.hidden || a.sample || stale(a, prefs.interval, now)) continue
    const seen = new Map()
    for (const r of visibleReadings(a)) {
      if (r.remaining == null || stale(a, prefs.interval, now, r)) continue
      const prev = seen.get(r.pool)
      if (prev == null || r.remaining < prev) seen.set(r.pool, r.remaining)
    }
    for (const val of seen.values()) pools.push(val)
  }
  pools.sort((x, y) => x - y)
  if (pools.length < 2) return ''
  return `${percentage(pools[0])} · ${percentage(pools[1])}`
}

export function percentage(n) {
  if (n > 0 && n < 1) return '<1%'
  if (n > 99 && n < 100) return '>99%'
  return Math.round(n)+'%'
}

export function appendHistory(history, a, now) {
  if (a.sample || providers[a.kind].cli) return history
  const point = {at: now, values:a.rows.map(r => ({
    key:keyOf(r), remaining:r.remaining, amount:r.amount, currency:r.currency, reset:r.reset,
    spent:r.pool==='keyBudget'?r.parts?.find(([name])=>name==='spent')?.[1]:undefined
  }))}
  const recent = (history[a.id] || []).filter(p => p.at >= now - 30*86400)
  if (recent.length && now-recent.at(-1).at < 300) recent.pop()
  return {...history,[a.id]:[...recent.slice(-8639),point]}
}

export function pruneHistory(history) {
  const next = {}
  for (const [id, points] of Object.entries(history || {})) {
    if (Array.isArray(points) && points.length > 1) {
      next[id] = points.slice(Math.ceil(points.length / 2))
    }
  }
  return next
}

function grantDetails({initial, source, limits, received, cash}, amount, expires) {
  const out = {}, ctl = /[\u0000-\u001F\u007F-\u009F]/
  if (initial != null && initial !== '') {
    if (typeof initial !== 'string' || !/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(initial) || Number(initial) < Number(amount)) throw new Error('grant')
    out.initial = initial
  }
  for (const [k, v, n] of [['source', source, 36], ['limits', limits, 120]]) {
    if (v == null || v === '') continue
    if (typeof v !== 'string' || v.length > n || ctl.test(v)) throw new Error('grant')
    out[k] = v
  }
  if (received != null && received !== '') {
    if (typeof received !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(received)) throw new Error('grant')
    const date = new Date(received+'T00:00:00')
    const [year,month,day] = received.split('-').map(Number)
    if (date.getFullYear()!==year || date.getMonth()+1!==month || date.getDate()!==day ||
        (expires!=null && date.getTime()/1000>expires)) throw new Error('grant')
    out.received = received
  }
  if (typeof cash === 'boolean') out.cash = cash
  else if (cash != null) throw new Error('grant')
  return out
}

export function grantRecord(id,label,{amount,currency,expires,at,...details}) {
  if (!['USD','CNY','credits'].includes(currency) || typeof amount!=='string' ||
      !/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(amount) ||
      !Number.isSafeInteger(at) || at<=0 || (expires!==null && (!Number.isSafeInteger(expires)||expires<=0)))
    throw new Error('grant')
  const grant={amount,currency,expires,at,...grantDetails(details,amount,expires)}
  return {id,label,kind:'grant',at,grant,rows:[{pool:'manual',window:'balance',amount,currency,parts:[]}]}
}

export function snapshot(accounts, prefs) {
  return JSON.stringify({
    accounts:accounts.filter(a=>!a.sample).map(({id,kind,label,hidden,focus,grant,muted})=>
      ({id,kind,label,hidden,focus,grant:kind==='grant'?grant:undefined,muted:muted?.length?muted:undefined})),
    prefs:Object.fromEntries(Object.keys(defaults).map(k=>[k,prefs[k]]))
  })
}

export function loadSettings(raw) {
  if (!raw) return {accounts:[],prefs:{...defaults}}
  const config=JSON.parse(raw)
  if (!Array.isArray(config.accounts) || !config.prefs || typeof config.prefs !== 'object' || Array.isArray(config.prefs)) throw new Error('storage')
  const ids=new Set()
  const accounts=config.accounts.map(({id,kind,label,hidden,focus,grant,muted})=>{
    if (!Object.hasOwn(providers,kind) || ids.has(id) || typeof label !== 'string' ||
        (providers[kind].cli ? id!==kind : !/^[a-f0-9-]{36}$/.test(id))) throw new Error('storage')
    ids.add(id)
    if(kind==='grant') return {...grantRecord(id,label.slice(0,36),grant),hidden:!!hidden}
    if(muted!==undefined && (!Array.isArray(muted)||muted.some(v=>typeof v!=='string')))throw new Error('storage')
    return {id,kind,label:label.slice(0,36),hidden:!!hidden,focus,muted,rows:[]}
  })
  const rawPrefs=config.prefs
  const prefs={...defaults}
  for(const k of Object.keys(defaults)){
    if(Object.hasOwn(rawPrefs,k)) prefs[k]=rawPrefs[k]
  }
  if (![0,5,15,30,60].includes(prefs.interval)) prefs.interval=5
  if (![5,10,20,30].includes(prefs.threshold)) prefs.threshold=20
  if (![15,30,60,180,360].includes(prefs.cooldown)) prefs.cooldown=60
  if (![2,3,5].includes(prefs.spikeMultiple)) prefs.spikeMultiple=3
  if (!['en','zh','system'].includes(prefs.lang)) prefs.lang='system'
  if (!['system','light','dark'].includes(prefs.theme)) prefs.theme='system'
  if (!['small','standard','large'].includes(prefs.orbSize)) prefs.orbSize='standard'
  for(const k of ['mascot','private','alerts','recovery','history','orb','orbSnap','orbDim','orbFullscreenHide','orbScroll','seenTip','globalHotkeys','claudeLocalTokens','claudeLogsOnly','animation','exhaustion','forecastAlert','budgetAlert','spikeAlert','authAlert']){
    prefs[k]=typeof rawPrefs[k]==='boolean'?rawPrefs[k]:defaults[k]
  }
  if(prefs.tokens!==null && typeof prefs.tokens!=='boolean') prefs.tokens=defaults.tokens
  if(prefs.pin!==null && typeof prefs.pin!=='string') prefs.pin=null
  if (!['manual','urgent','remaining','recent','provider','account'].includes(prefs.sort))prefs.sort='urgent'
  prefs.onboarded = accounts.length > 0 ? true : !!rawPrefs.onboarded
  if (typeof prefs.quietStart !== 'string' || !/^\d{2}:\d{2}$/.test(prefs.quietStart)) prefs.quietStart = ''
  if (typeof prefs.quietEnd !== 'string' || !/^\d{2}:\d{2}$/.test(prefs.quietEnd)) prefs.quietEnd = ''
  const validMuted={}
  if(rawPrefs.mutedPools && typeof rawPrefs.mutedPools==='object' && !Array.isArray(rawPrefs.mutedPools)){
    for(const [k,v] of Object.entries(rawPrefs.mutedPools)){
      if(Array.isArray(v)&&v.every(x=>typeof x==='string')) validMuted[k]=v
    }
  }
  prefs.mutedPools=validMuted
  if (!['main','tightest','icon'].includes(prefs.trayMode)) prefs.trayMode = 'main'
  if (![0,24,72].includes(prefs.expiryAlertHours)) prefs.expiryAlertHours = 0
  return {accounts,prefs}
}

export function demo(now) {
  const window=(pool,window,remaining,delay)=>({pool,window,remaining,reset:now+delay,parts:[]})
  return [
    {kind:'codex',id:'sample-a',label:'Studio',at:now,rows:[window('codex','5h',8,4680),window('codex','weekly',46,167400)]},
    {kind:'minimax',id:'sample-b',label:'Team',at:now,rows:[window('general','weekly',72,176400)]},
    {kind:'agy',id:'sample-c',label:'Personal',error:'network',at:now-7860,rows:[window('Gemini Models','weekly',31,65000)]},
    {kind:'deepseek',id:'sample-d',label:'Studio',at:now,rows:[{pool:'wallet',window:'balance',currency:'CNY',amount:'36.20',parts:[['cash','30.00'],['gift','6.20']]}]}
  ].map(a=>({...a,sample:true}))
}

// Keep the provider's unit and precision. A remaining percentage is not a
// balance, and a cumulative charge is not a quota left to spend.
export function quotaRecord(a, row, prefs, now) {
  const estimated=a.kind==='opus' || row?.pool==='estimated'
  const spent=['usage','spent','estimated'].includes(row?.pool)
  const source=a.grant?'manual':estimated?'estimate':spent?'api-spend':providers[a.kind].wallet?'wallet':providers[a.kind].cli?'cli':'api-quota'
  const percent=row?.remaining!=null
  const left=percent?row.remaining:spent||row?.pool==='cap'?null:row?.amount??null
  const expires=a.grant?.expires??(row?.window==='expiry'?row.reset:null)
  const error=stale(a,prefs.interval,now,row)
  const status=a.busy?'refreshing':error?error:row?.available===false?'unavailable':
    left==null&&!spent&&row?.pool!=='cap'?'unknown':
    left!=null&&Number(left)===0?'exhausted':isExpiringSoon(a,now)?'expiring':
    percent&&left<=prefs.threshold?'low':'ok'
  return {
    provider:a.kind,account:a.id,model:row?.model??null,pool:row?.pool??null,
    source,confidence:a.grant?'entered':estimated?'estimated':a.kind==='grok'?'derived':'reported',
    unit:percent?'%':row?.currency??null,window:row?.window??null,
    total:percent?100:a.grant?.initial??(row?.pool==='cap'?row.amount:null),
    used:percent?Number((100-left).toFixed(6)):spent?row.amount??null:null,
    remaining:left,reset:expires?null:row?.reset??null,expires,updated:a.at??null,status
  }
}
