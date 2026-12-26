import {providers, defaults, primary, mainReading, stale, due, backoff, eventFor, expiringEventFor, tightestTrayLabel, demo, keyOf, appendHistory, pruneHistory, loadSettings, snapshot, inQuietHours, resetAlertBaseline} from './model.js'
import {t, language, zh, time, displayValue, nameOf, metric, issue} from './labels.js'
import {allowAlert,exhaustedRow,usageSpike} from './alerts.js'
import {budgetAction,budgetWarnings,cleanBudgets} from './budget.js'
import {statsExport} from './stats.js'
import {statsContext,dateText} from './insights.js'
import {observePace,paceWarnings} from './pace.js'
import {view} from './view.js'
import {grantRecord,uniqueLabel,cyclePin,enroll} from './model.js'
import {tokenKinds,midnights,buildCsvSummary} from './tokens.js'
import {enabled,todayText} from './meter.js'
import {parseIntakeConfig,planIntakeImport,buildIntakeExport,buildAgentPrompt,runBatchConnect,batchCandidates} from './intake.js'

const panel=document.querySelector('#panel')
const feedback=document.querySelector('#feedback')
const now=()=>Math.floor(Date.now()/1000)
const native=!!window.__TAURI__
const invoke=(cmd,args)=>native?window.__TAURI__.core.invoke(cmd,args):Promise.reject('browser')
const SETTINGS='quotapip-settings-1', SETTINGS_BACKUP='quotapip-settings-backup-1', HISTORY='quotapip-history-1'
let config, history, storageError=false
try {
  const raw=localStorage.getItem(SETTINGS)
  config=loadSettings(raw)
  config.prefs.budgets=cleanBudgets(config.prefs.budgets)
  history=JSON.parse(localStorage.getItem(HISTORY)||'{}')
  if(!history||typeof history!=='object'||Array.isArray(history)) throw new Error('storage')
} catch {
  storageError=true
  try {
    const bad=localStorage.getItem(SETTINGS)
    if(bad) localStorage.setItem(SETTINGS_BACKUP,bad)
  } catch {}
  config={accounts:[],prefs:{...defaults}}
  history={}
}
const live=config.accounts
const s={...config,history,storageError,page:storageError?'recover':'home',native,now:now(),detected:[],skippedTools:new Set(),sample:false,selected:'',login:null,localMeters:false,proxy:false,batchSelected:new Set(),batchResults:{},batchBusy:false,intakePreview:null,intakeSelected:new Set(),intakeResults:{}}
let routes=[],toastTimer,toastClearTimer, lastTitle='', lastOrb='', lastLang, nextTick, active=0, lastDay=0
let pets=0, isComposing=false, meterGen=0, staggerTimer=null

function scheduleStaggered(){
  clearTimeout(staggerTimer)
  const delay=1500+Math.floor(Math.random()*2500)
  staggerTimer=setTimeout(()=>{staggerTimer=null;schedule(false)},delay)
}

function toast(msg) {
  clearTimeout(toastTimer)
  clearTimeout(toastClearTimer)
  feedback.textContent=msg
  feedback.classList.add('show')
  toastTimer=setTimeout(()=>{
    feedback.classList.remove('show')
    toastClearTimer=setTimeout(()=>{
      if(!feedback.classList.contains('show')) feedback.textContent=''
    },220)
  },3400)
}
function failure(err) {
  toast(issue(String(err).split(':')[0]))
}
function save() {
  if (s.sample) return
  if (storageError) throw new Error('storage')
  try {localStorage.setItem(SETTINGS,snapshot(live,config.prefs))}
  catch {throw new Error('storage')}
}

async function downloadBlob(content,filename,mime){
  if(s.nativeExport)return invoke('save_export',{filename,content})
  const blob=new Blob([content],{type:mime})
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url
  link.download=filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

function isValidHistory(obj){
  if(!obj||typeof obj!=='object'||Array.isArray(obj))return false
  for(const points of Object.values(obj)){
    if(!Array.isArray(points))return false
    for(const pt of points){
      if(!pt||typeof pt!=='object'||!Number.isFinite(pt.at)||!Array.isArray(pt.values))return false
    }
  }
  return true
}

function storeHistory(next,explicit=false){
  if(storageError) throw new Error('storage')
  const hadHistory=Object.keys(s.history||{}).length>0
  let candidate=next
  for(let attempt=0;attempt<12;attempt++){
    if(!Object.keys(candidate).length){
      localStorage.removeItem(HISTORY)
      s.history={}
      if(native&&(explicit||hadHistory))invoke('trends_clear').catch(failure)
      return
    }
    const serialized=JSON.stringify(candidate)
    if(serialized.length>950_000){
      candidate=pruneHistory(candidate)
      continue
    }
    try{
      localStorage.setItem(HISTORY,serialized)
      s.history=candidate
      if(native)invoke('trends_save',{data:candidate}).catch(failure)
      return
    }catch{
      candidate=pruneHistory(candidate)
    }
  }
  localStorage.removeItem(HISTORY)
  s.history={}
  if(native&&(explicit||hadHistory))invoke('trends_clear').catch(failure)
}

function trimHistory() {
  const day=Math.floor(now()/86400)
  if(storageError || day===lastDay) return
  lastDay=day
  const kept={}
  for(const a of live) {
    if (providers[a.kind].cli) continue
    const points=(s.history[a.id]||[]).filter(pt=>pt.at>=now()-30*86400)
    if(points.length) kept[a.id]=points
  }
  storeHistory(kept)
}

function drawTray() {
  if(!native) return
  if(lastLang!==zh){
    lastLang=zh
    invoke('set_language',{zh}).catch(failure)
  }
  const a=primary(live,config.prefs.pin)
  const err=a && stale(a,config.prefs.interval,now())
  const row=mainReading(a)
  const mask=s.prefs.private
  const value=displayValue(row)
  const fullTitle=mask||!a?'':err&&err!=='pending'?'—':a.grant?t('手填 ','Manual ')+value:row.window==='spent'?t('已用 ','Spent ')+value:row.currency==='credits'?value+' cr':value
  const title=fullTitle.length<=14 ? fullTitle : t('查看详情','Details')
  let trayTitle=title
  if(s.mac){
    if(mask||config.prefs.trayMode==='icon') trayTitle=''
    else if(config.prefs.trayMode==='tightest') trayTitle=tightestTrayLabel(live,config.prefs,now())||title
  }
  let tip='QuotaPip'
  if(a&&!mask){
    const info=err?issue(err):(a.kind==='agy'?row.pool.replace(/ models$/i,'')+' · ':'')+metric(row)+' '+value
    const label=nameOf(a)
    const withName=label+' · '+info
    tip=withName.length<=60?withName:info.length<=60?info:t('展开查看','Open for details')
    const reset=!err&&row.reset?' · '+time(row.reset,true):''
    if(tip.length+reset.length<=60)tip+=reset
  }
  if(s.mac){
    const usage=mask?'':todayText(s)
    const meter=usage?usage+t(' · 本机合计',' · Local total'):''
    const display={show:!!config.prefs.orb&&(!!a||!!config.prefs.onboarded||enabled(s)),title:title.length>9?t('详情','View'):title,tip,meter,
      fraction:!err&&!mask&&row?.remaining!=null?row.remaining/100:null,
      low:!mask&&!err&&row?.remaining!=null&&row.remaining<=config.prefs.threshold,
      zh,busy:live.some(x=>x.busy),mascot:!!config.prefs.mascot,
      size:config.prefs.orbSize||'standard',
      snap:config.prefs.orbSnap!==false,
      dim:!!config.prefs.orbDim,
      fullscreenHide:config.prefs.orbFullscreenHide!==false,
      scroll:config.prefs.orbScroll!==false,
      private:!!mask}
    const signature=JSON.stringify(display)
    if(lastOrb!==signature){
      lastOrb=signature
      invoke('orb_update',{display}).catch(e=>{lastOrb='';failure(e)})
    }
  }
  const stamp=JSON.stringify([trayTitle,tip,!!mask])
  if(stamp===lastTitle) return
  lastTitle=stamp
  invoke('status',{title:trayTitle,tip,private:!!mask}).catch(e=>{lastTitle='';failure(e)})
}

function render(fresh=false, restoreScroll=null) {
  s.now=now()
  s.busy=s.accounts.some(a=>a.busy)
  const bodyEl=document.querySelector('#body')
  const old=bodyEl?.scrollTop||0
  const rationaleOpen=!fresh && !!panel.querySelector('details.rationale')?.open
  const projectsOpen=!fresh && !!panel.querySelector('details.token-projects')?.open
  const targetsOpen=!fresh && !!panel.querySelector('details.other-targets')?.open
  const focused=document.activeElement?.dataset
  language(s.prefs.lang)
  document.documentElement.dataset.theme=s.prefs.theme
  document.documentElement.classList.toggle('still',s.prefs.animation===false)
  document.documentElement.classList.toggle('compact',!s.prefs.mascot)
  panel.innerHTML=view(s)
  if(rationaleOpen){
    const d=panel.querySelector('details.rationale')
    if(d) d.open=true
  }
  if(projectsOpen){
    const d=panel.querySelector('details.token-projects')
    if(d) d.open=true
  }
  if(targetsOpen){
    const d=panel.querySelector('details.other-targets')
    if(d) d.open=true
  }
  const nextBody=document.querySelector('#body')
  if(nextBody) nextBody.scrollTop=restoreScroll!=null?restoreScroll:fresh?0:old
  if (!fresh && focused) {
    const controls=[...panel.querySelectorAll('button,select,input')]
    let match=controls.find(el=>
      (focused.do && el.dataset.do===focused.do && el.dataset.id===focused.id) ||
      (focused.pref && el.dataset.pref===focused.pref))
    if (match?.disabled && focused.id) {
      const opp=focused.do==='up'?'down':focused.do==='down'?'up':null
      match=(opp && controls.find(el=>!el.disabled && el.dataset.do===opp && el.dataset.id===focused.id))
        || controls.find(el=>!el.disabled && el.dataset.do==='detail' && el.dataset.id===focused.id)
        || null
    }
    match?.focus({preventScroll:true})
  }
  drawTray()
}

// Portable appearance settings never grant permissions or replace accounts.
function portablePrefs(prefs){
  const keys=['lang','theme','mascot','orbSize','orbSnap','orbDim','orbFullscreenHide','orbScroll','trayMode','sort']
  return Object.fromEntries(keys.filter(k=>Object.hasOwn(prefs,k)).map(k=>[k,prefs[k]]))
}

function clearPreview(){
  s.budgetEdit=s.budgetConfirm=s.budgetDraftSource=null
  s.budgetError=''
  s.statsExport=null
  s.intakePreview=null
  s.intakeSelected.clear()
  s.intakeResults={}
  s.promptFallback=false
  s.importPrefs=null
}

function go(page,id='',replace=false){
  if(s.connecting)return
  clearPreview()
  // Clear any secret field before leaving the connect form.
  const secret=panel.querySelector('input[name="secret"]')
  if(secret) secret.value=''
  feedback.classList.remove('show')
  const curScroll=document.querySelector('#body')?.scrollTop||0
  if(replace)routes=[]
  else routes.push([s.page,s.selected,curScroll])
  if(page==='detail'&&!s.prefs.private){
    const a=s.accounts.find(x=>x.id===id)
    if(a)a.lastViewed=Date.now()
  }
  s.page=page
  s.selected=id
  render(true)
  if(['history','plan'].includes(page))syncTokens().catch(failure)
}

function back(){
  if(s.connecting)return
  clearPreview()
  const secret=panel.querySelector('input[name="secret"]')
  if(secret) secret.value=''
  if(!routes.length && ['home','glance','recover'].includes(s.page)) {if(native) invoke('hide').catch(failure);return}
  let scroll=0
  ;[s.page,s.selected,scroll]=routes.pop()||['home','',0]
  render(true,scroll)
  if(['tokens','plan','history'].includes(s.page))syncTokens().catch(failure)
}

function updateView() {
  // Never disrupt active typing or IME composition in forms.
  if((s.page==='plan'&&s.budgetEdit)||isComposing || (['rename','connect','grant','plan','history'].includes(s.page) && panel.contains(document.activeElement) && document.activeElement.matches('input,textarea,select'))) {
    drawTray()
    return
  }
  if(['home','glance','detail','history','plan','tokens','diagnostics'].includes(s.page)) render()
  else drawTray()
}

async function syncTokens(manual=false){
  if(!native||!(s.mac||s.windows)||storageError||s.sample)return
  const planning=s.page!=='tokens'&&s.prefs.budgets.some(b=>b.active&&b.source!=='manual')
  const span=['history','plan'].includes(s.page)||planning?62:s.tokenRangeDays===30?30:7
  const range=midnights(now(),span)
  const kinds=enabled(s)?tokenKinds(live,config.prefs,s.windows):[]
  const key=JSON.stringify([kinds,range])
  if(!kinds.length){
    meterGen++
    s.statsExport=null
    s.statsFilters={}
    s.csvPreview=''
    if(!s.meter)return
    s.meter=null
    s.tokenSource=''
    updateView()
    await invoke('token_usage',{kinds:[],range})
    return
  }
  const changed=s.meter?.key!==key
  if(changed){
    s.meter={range,key,gen:++meterGen}
    s.csvPreview=''
    if(!kinds.includes(s.tokenSource))s.tokenSource=''
    if(Number.isInteger(s.tokenPeriod))s.tokenPeriod='today'
  }
  const m=s.meter
  const myGen=m.gen
  if(m.busy||!manual&&!changed&&(!s.prefs.interval||now()-m.started<Math.max(55,s.prefs.interval*60-5)))return
  m.started=now()
  m.busy=true
  if(changed||s.page==='tokens')updateView()
  try{
    const data=await invoke('token_usage',{kinds,range})
    if(s.meter!==m || myGen!==meterGen)return
    if(!kinds.every(k=>Array.isArray(data?.[k]?.days)&&data[k].days.length===span))throw new Error('format')
    m.data=data
    m.failed=false
    m.at=now()
  }catch{
    if(s.meter!==m || myGen!==meterGen)return
    m.failed=true
    s.statsExport=null
  }finally{
    m.busy=false
    if(s.meter===m&&myGen===meterGen&&!s.sample){
      updateView()
      if(!m.failed)checkUsageAlerts(m)
    }
  }
}

function petPip(){
  const lines=zh?['噗噜！送你一颗小泡泡。','给你留了颗最圆的石子。','摸到了！再来一下？','皮皮在这儿，陪你一会儿。']:
    ['Pop! A bubble for you.','I saved you the smoothest pebble.','One more little pat?','I’ll float here with you.']
  toast(lines[pets++%lines.length])
  const target=panel.querySelector('.pet-target')?.parentElement
  if(target&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    target.classList.remove('patted')
    void target.offsetWidth
    target.classList.add('patted')
    target.addEventListener('animationend',()=>target.classList.remove('patted'),{once:true})
  }
  if(s.mac&&!s.sample&&s.prefs.orb)invokeIfNative('pet_orb')
}

function sample(enabled) {
  if(s.connecting)return
  s.sample=enabled
  s.accounts=enabled?demo(now()):live
  s.prefs=enabled?{...config.prefs,pin:null}:config.prefs
  s.csvPreview=''
  s.tokenRangeDays=7
  s.celebrate=false
  s.meter=null
  s.tokenSource=''
  meterGen++
  const dest=enabled?'home':(storageError?'recover':(s.mac&&live.length?'glance':'home'))
  go(dest,'',true)
  if(enabled)queue.length=0
  else schedule()
  invokeIfNative('set_language',{zh})
}

function invokeIfNative(command,args){
  if(native)invoke(command,args).catch(failure)
}

function claudeUsageOn(){return config.prefs.tokens===true&&config.prefs.claudeLocalTokens===true}

function refreshBatchDefaults(){
  const candidates=batchCandidates({detected:s.detected,connectedKinds:live.map(a=>a.kind),skippedTools:s.skippedTools,mac:!!s.mac,windows:!!s.windows,claudeUsageOn:claudeUsageOn()})
  s.batchSelected=new Set(candidates.filter(k=>k!=='claude'))
}

async function connectLocalKind(kind,label=''){
  if(s.sample)throw 'invalid'
  if(kind==='claude'){
    if(!(s.mac||s.windows)||!native)throw 'unsupported'
    if(claudeUsageOn())return
    const prev={tokens:config.prefs.tokens,claudeLocalTokens:config.prefs.claudeLocalTokens,claudeLogsOnly:config.prefs.claudeLogsOnly}
    Object.assign(config.prefs,{tokens:true,claudeLocalTokens:true,claudeLogsOnly:!prev.tokens||prev.claudeLogsOnly})
    try{save()}catch{Object.assign(config.prefs,prev);throw 'storage'}
    await syncTokens(true)
    return
  }
  if(!providers[kind]?.cli)throw 'invalid'
  if(kind==='grok'&&!s.mac)throw 'unsupported'
  if(!s.detected.includes(kind))throw 'missing'
  if(live.some(a=>a.id===kind))throw 'invalid'
  const rows=await invoke('refresh',{kind,id:kind})
  if(!Array.isArray(rows)||!rows.length)throw 'format'
  const a={id:kind,kind,label:uniqueLabel(live,kind,label),rows:[]}
  live.push(a)
  try{save()}catch{live.pop();throw 'storage'}
  received(a,rows)
  syncTokens().catch(failure)
}

async function detect(){
  s.detected=native?await invoke('detect'):[]
  refreshBatchDefaults()
  if(s.page==='home'||s.page==='add'||s.page==='onboard-sources'||(s.page==='connect'&&panel.querySelector('[data-do="detect"]'))) render()
}

const notified=new Map()
function sendAlert(key,event,body){
  if(!native||s.sample||storageError||!allowAlert(notified,config.prefs,key,event,now()))return
  invokeIfNative('notify',{body})
}
function checkUsageAlerts(m){
  if(!native||s.sample||config.prefs.private)return
  const prefs=config.prefs
  if(prefs.spikeAlert&&usageSpike(m,prefs.spikeMultiple)){
    sendAlert('spike',m.range.at(-2),t('今天的本机用量明显高于近期日均，请查看统计。','Local usage is higher than usual today. Check Statistics.'))
  }
  if(prefs.budgetAlert)for(const warning of budgetWarnings({...s,now:now()})){
    sendAlert(warning.key.split(':').slice(0,2).join(':'),warning.key,warning.body)
  }
}

function received(a,rows) {
  const at=now()
  const zero=exhaustedRow(a,rows,config.prefs,at)
  const transition=eventFor(a,rows,config.prefs,at)
  Object.assign(a,{rows,at,error:null,failures:0,blocked:false,retry:null})
  if(config.prefs.history&&!config.prefs.private&&providers[a.kind].cli)observePace(a,at)
  if(config.prefs.history&&!config.prefs.private&&!providers[a.kind].cli){
    try{storeHistory(appendHistory(s.history,a,at))}
    catch{toast(issue('storage'))}
  }
  checkExpiryAlerts()
  if(zero){
    sendAlert('empty:'+a.id+':'+keyOf(zero),zero.reset||at,nameOf(a)+' · '+metric(zero)+' · '+t('已耗尽','Exhausted'))
    return
  }
  if(config.prefs.forecastAlert&&(!transition||!config.prefs.alerts)){
    const w=paceWarnings({...s,accounts:[a],now:at})[0]
    if(w)sendAlert('forecast:'+a.id,w.key,w.body)
  }
  if(!transition || !native || s.sample)return
  const {type,row}=transition
  if(type==='restored'){
    if(primary(live,config.prefs.pin)===a && !s.sample && !config.prefs.private) {
      s.celebrate=true
      setTimeout(()=>{s.celebrate=false},600)
    }
    if(!config.prefs.recovery) return
  }else if(!config.prefs.alerts) return
  if(config.prefs.private || inQuietHours(config.prefs,at)) return
  const label=nameOf(a)+' · '+metric(row)
  const extra=transition.merged>1?t(` 等 ${transition.merged} 项`,` +${transition.merged-1} more`):''
  const text=type==='restored'?t('额度已恢复','Limit reset'):t('额度不多了','Running low')+' · '+displayValue(row)+extra
  sendAlert(type+':'+a.id+':'+keyOf(row),row.reset??at,label+' · '+text)
}

async function refreshOne(a,manual=false) {
  if(a.sample) {toast(t('样例不会发起请求','Demo stays offline'));return}
  if(!due(a,config.prefs.interval,now(),manual)) return
  const seq=(a.reqSeq||0)+1
  a.reqSeq=seq
  a.busy=true
  updateView()
  try {
    const rows=await invoke('refresh',{kind:a.kind,id:a.id})
    if(!live.includes(a)||a.removing||a.reqSeq!==seq)return
    received(a,rows)
  } catch(e) {
    if(!live.includes(a)||a.removing||a.reqSeq!==seq)return
    a.failures=(a.failures||0)+1
    const at=now()
    const next=backoff(e,a.failures,at)
    // Add bounded 0-15s jitter on non-429 backoff (capped at 3600s total).
    if(next.error!=='limited' && next.retry!=null){
      next.retry=Math.min(at+3600,next.retry+Math.floor(Math.random()*16))
    }
    Object.assign(a,next)
    // Keep the previous reading in Details. The error masks it on live surfaces.
    if(a.error==='auth'||a.error==='denied'){
      delete a.pace
      if(config.prefs.authAlert&&!a.hidden)sendAlert('auth:'+a.id,a.at,nameOf(a)+' · '+t('需要重新登录或更新密钥','Sign in again or update your key'))
    }
  } finally {
    if(a.reqSeq===seq)a.busy=false
    updateView()
  }
}

const queue=[]
function pump(){
  while(queue.length && active<3){
    const {a,manual}=queue.shift()
    if(!live.includes(a))continue
    active++
    refreshOne(a,manual).catch(failure).finally(()=>{active--;pump()})
  }
}
function schedule(manual=false,item=null){
  if(!native || storageError)return
  if(s.sample){
    if(manual)toast(t('样例不会发起请求','Demo stays offline'))
    return
  }
  syncTokens(manual).catch(failure)
  for(const a of item?[item]:live){
    if(due(a,config.prefs.interval,now(),manual)&&!queue.some(q=>q.a===a)) queue.push({a,manual})
  }
  if(manual&&!queue.length&&!active)toast(t('没有可刷新的账户','Nothing ready to refresh'))
  pump()
}

function checkExpiryAlerts(){
  if(!native||s.sample||storageError||!config.prefs.expiryAlertHours) return
  const at=now()
  for(const a of live){
    const ev=expiringEventFor(a,config.prefs,at)
    if(!ev) continue
    const hrs=Math.max(1,Math.ceil(ev.remainingSec/3600))
    const left=hrs>=24?t(`约 ${Math.round(hrs/24)} 天后到期`,`expires in ~${Math.round(hrs/24)}d`):t(`约 ${hrs} 小时后到期`,`expires in ~${hrs}h`)
    sendAlert('expiry:'+a.id,ev.expires,nameOf(a)+' · '+left)
  }
}

function tick(){
  clearTimeout(nextTick)
  schedule()
  checkExpiryAlerts()
  try{trimHistory()}catch{toast(issue('storage'))}
  if(document.visibilityState==='hidden') drawTray()
  else updateView()
  nextTick=setTimeout(tick,60000-Date.now()%60000+100)
}

async function disconnect(a){
  if(a.removing || s.sample) return
  if(storageError){ toast(issue('storage')); return }
  a.removing=true
  let navigated=false
  render()
  try {
    const idx=live.indexOf(a)
    if(idx<0) return
    const nextAccounts=live.filter(x=>x!==a)
    const nextPrefs={...config.prefs,pin:config.prefs.pin===a.id?null:config.prefs.pin}
    // Persist the updated account list before deleting credentials so a storage failure never leaves an orphan entry.
    localStorage.setItem(SETTINGS,snapshot(nextAccounts,nextPrefs))
    if(!a.grant) await invoke('forget',{id:a.id,kind:a.kind})
    const h={...s.history}
    delete h[a.id]
    storeHistory(h)
    live.splice(idx,1)
    config.prefs.pin=nextPrefs.pin
    syncTokens().catch(failure)
    navigated=true
    go('home','',true)
  } finally {
    a.removing=false
    if(!navigated) render()
  }
}

async function action(key,id) {
  const a=s.accounts.find(x=>x.id===id)
  const selected=s.accounts.find(x=>x.id===s.selected)
  if (s.connecting && !['hide','quit'].includes(key)) return
  try{
    if(key.startsWith('budget-')){
      const draft=key==='budget-pick-source'?[...panel.querySelectorAll('.bdg-form [name]')].filter(el=>!['budget-source','budget-manual','budget-price'].includes(el.name)).map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]):[]
      budgetAction(s,key,id,{render,save,toast})
      if(['budget-save','budget-toggle','budget-manual-save'].includes(key)&&!s.budgetEdit)checkUsageAlerts(null)
      for(const [name,v] of draft){
        const el=panel.querySelector('.bdg-form [name="'+name+'"]')
        if(el&&el.type==='checkbox')el.checked=v
        else if(el)el.value=v
      }
      if(['budget-add','budget-edit'].includes(key))panel.querySelector('.bdg-form')?.scrollIntoView({block:'start'})
      if(key==='budget-save'&&!s.budgetEdit)panel.querySelector('.bdg-card')?.scrollIntoView({block:'nearest'})
      return
    }
    switch(key){
      case 'go': go(id,'',true);return
      case 'back':back();return
      case 'hide':case 'quit': await invoke(key);return
      case 'demo': sample(true);return
      case 'demo-exit': sample(false);return
      case 'detect': await detect();return
      case 'stats-filters':s.statsOpen=!s.statsOpen;render();return
      case 'stats-reset':s.statsFilters={};s.statsExport=null;render();return
      case 'stats-day':
        s.statsExport=null
        s.statsPeriod='custom'
        s.statsStart=s.statsEnd=id
        render(true)
        return
      case 'stats-rank':{
        const [key,index]=id.split('-')
        if(!['model','tool','project'].includes(key))return
        const item=statsContext(s).current[key+'s'][Number(index)]
        if(!item)return
        s.statsExport=null
        s.statsFilters={...s.statsFilters,[key]:item.name}
        render(true)
        return
      }
      case 'stats-cancel':s.statsExport=null;render();return
      case 'stats-export':
        s.statsExport=statsExport(s,id)
        if(!s.statsExport){toast(t('该时段没有可导出的记录','No records for that period'));return}
        render()
        panel.querySelector('[data-do="stats-download"]')?.focus()
        return
      case 'stats-download':
        if(s.statsExport&&enabled(s)&&!s.prefs.private){
          const {content,filename,mime}=s.statsExport
          await downloadBlob(content,filename,mime)
          if(s.nativeExport)toast(t('已存入下载文件夹','Saved to Downloads'))
          s.statsExport=null
          render()
        }
        return
      case 'onboard-scan':
        s.skippedTools.clear()
        go('onboard-sources','')
        await detect()
        return
      case 'onboard-skip-tool':
        s.skippedTools.add(id)
        s.batchSelected.delete(id)
        render()
        return
      case 'onboard-unskip-tool':
        s.skippedTools.delete(id)
        render()
        return
      case 'onboard-skip':
        config.prefs.onboarded=true
        save()
        go('home','',true)
        return
      case 'onboard-connect-selected': {
        if(s.sample||s.batchBusy)return
        const kinds=[...s.batchSelected]
        if(!kinds.length)return
        s.connecting=s.batchBusy=true
        render()
        try{
          const results=await runBatchConnect(kinds,k=>connectLocalKind(k))
          results.forEach(r=>{s.batchResults[r.kind]=r})
          s.batchSelected=new Set(results.filter(r=>!r.ok).map(r=>r.kind))
        }finally{s.connecting=s.batchBusy=false;render()}
        return
      }
      case 'onboard-retry': {
        if(s.sample||s.batchBusy||!id)return
        s.connecting=s.batchBusy=true
        render()
        try{
          const [r]=await runBatchConnect([id],k=>connectLocalKind(k))
          s.batchResults[id]=r
          if(r.ok)s.batchSelected.delete(id)
        }finally{s.connecting=s.batchBusy=false;render()}
        return
      }
      case 'claude-usage-optin':
        if(s.sample)return
        await connectLocalKind('claude')
        s.batchResults.claude={kind:'claude',ok:true}
        s.batchSelected.delete('claude')
        render()
        return
      case 'intake-copy-prompt': {
        try{
          if(!navigator.clipboard?.writeText)throw new Error('clipboard')
          await navigator.clipboard.writeText(buildAgentPrompt(zh))
          toast(t('已复制接入提示词','Intake prompt copied'))
        }catch{
          s.promptFallback=true
          render()
          panel.querySelector('#prompt-copy')?.select()
          toast(t('请手动复制选中的提示词','Copy the selected prompt manually'))
        }
        return
      }
      case 'intake-cancel':clearPreview();render();return
      case 'intake-import':
        if(!s.sample&&!s.prefs.private)panel.querySelector('input[data-do="intake-file"]')?.click()
        return
      case 'intake-export':
        if(!s.sample&&!config.prefs.private){
          const exported=buildIntakeExport({accounts:live,prefs:config.prefs})
          if(!exported.sources.length){toast(t('暂无可导出来源','No supported sources yet'));return}
          await downloadBlob(JSON.stringify(exported,null,2),'quotapip-intake.json','application/json;charset=utf-8')
          toast(t('已导出脱敏接入配置到下载文件夹','Sanitized config saved to Downloads'))
        }
        return
      case 'intake-apply': {
        if(s.sample||s.prefs.private||!s.intakePreview)return
        const entries=s.intakePreview.entries.filter(e=>e.selectable&&s.intakeSelected.has(e.index)&&!s.intakeResults[e.provider]?.ok)
        if(!entries.length)return
        s.connecting=true
        render()
        try{
          for(const e of entries){
            try{
              await connectLocalKind(e.provider)
              s.intakeSelected.delete(e.index)
              s.intakeResults[e.provider]={kind:e.provider,ok:true}
            }catch(err){
              s.intakeResults[e.provider]={kind:e.provider,ok:false,error:String(err?.message??err).split(':')[0]||'invalid'}
            }
          }
        }finally{s.connecting=false;render()}
        return
      }
      case 'dismiss-tip':
        config.prefs.seenTip=true
        try{save()}catch{}
        render()
        return
      case 'recover-download': {
        let backup=''
        try{backup=localStorage.getItem(SETTINGS_BACKUP)||''}catch{}
        if(!backup){
          toast(t('未找到损坏设置备份','No backup file found'))
          return
        }
        await downloadBlob(backup,'quotapip-settings-backup.json','application/json;charset=utf-8')
        toast(t('已下载损坏设置备份','Backup file downloaded'))
        return
      }
      case 'export-config':
        if(!s.sample&&!config.prefs.private){
          const clean=JSON.stringify({accounts:[],prefs:portablePrefs(config.prefs)},null,2)
          await downloadBlob(clean,'quotapip-settings.json','application/json;charset=utf-8')
          toast(t('已将偏好设置存入下载文件夹','Preferences saved to Downloads'))
        }
        return
      case 'apply-config':
        if(s.importPrefs&&!s.sample&&!s.prefs.private){
          const next={...config.prefs,...s.importPrefs}
          localStorage.setItem(SETTINGS,snapshot(live,next))
          Object.assign(config.prefs,next)
          clearPreview()
          render()
          toast(t('已更新外观与语言','Appearance preferences imported'))
        }
        return
      case 'import-config':
        if(!s.sample&&!s.prefs.private){
          const input=panel.querySelector('input[data-do="import-config-file"]')
          input?.click()
        }
        return
      case 'recover-reset':
        try{
          localStorage.removeItem(SETTINGS)
          localStorage.removeItem(HISTORY)
        }catch{}
        storageError=false
        s.storageError=false
        live.length=0
        Object.assign(config.prefs,{...defaults})
        s.history={}
        go('home','',true)
        toast(t('已重置，原备份已保留','Reset complete · backup kept'))
        return
      case 'toggle-private': {
        clearPreview()
        const next=!s.prefs.private
        s.prefs.private=next
        if(!s.sample){
          config.prefs.private=next
          if(!next) resetAlertBaseline(live)
          try{save()}catch{toast(issue('storage'))}
          syncTokens().catch(failure)
        }
        render()
        return
      }
      case 'orb-reset':
        if(s.mac&&native) invokeIfNative('orb_reset')
        toast(t('已恢复浮球默认位置','Pip position reset'))
        return
      case 'mute-pool-alert': {
        const [accId,pool]=String(id).split('~')
        if(!accId||!pool)return
        config.prefs.mutedPools ||= {}
        const list=new Set(config.prefs.mutedPools[accId]||[])
        if(list.has(pool))list.delete(pool)
        else list.add(pool)
        config.prefs.mutedPools[accId]=[...list]
        try{save()}catch{toast(issue('storage'))}
        render()
        return
      }
      case 'test-notify':
        if(config.prefs.private){
          toast(t('隐私模式下已暂停通知','Alerts paused in privacy mode'))
          return
        }
        if(native&&!s.sample){
          invokeIfNative('notify',{body:t('样例通知 · QuotaPip 提醒工作正常','Sample alert · QuotaPip alerts are working')})
          toast(t('已发送样例通知','Sample alert sent'))
        }
        return
      case 'diagnostics': go('diagnostics','');return
      case 'copy-diag': {
        const el=panel.querySelector('.diag-box')
        if(!el)return
        try{
          if(!navigator.clipboard?.writeText) throw new Error('clipboard')
          await navigator.clipboard.writeText(el.textContent)
          toast(t('已复制脱敏摘要','Sanitized summary copied'))
        }catch{
          toast(t('无法复制，请手动选择文本复制','Copy unavailable · select text manually'))
        }
        return
      }
      case 'diag-save': {
        const el=panel.querySelector('.diag-box')
        if(!el)return
        await downloadBlob(el.textContent,'quotapip-diagnostics.txt','text/plain;charset=utf-8')
        toast(t('已保存脱敏摘要','Sanitized summary saved'))
        return
      }
      case 'portal': await invoke('open_portal',{kind:id});return
    case 'grant':if(!s.sample)go('grant',id);return
    case 'add':if(!s.sample){go('add');await detect()}return
    case 'select':if(!s.sample&&providers[id])go('connect',id);return
    case 'privacy':case 'manage':case 'remove':case 'detail':case 'clear':case 'rename':go(key,id);return
    case 'refresh':schedule(true);return
    case 'tokens':
      if(enabled(s)){
        s.tokenExact=false
        s.tokenSource=id||''
        s.tokenPeriod='today'
        s.tokenRangeDays=7
        go('tokens')
        await syncTokens()
      }
      return
    case 'token-retry':await syncTokens(true);return
    case 'token-precision':s.tokenExact=!s.tokenExact;render();return
    case 'token-day': {
      const last=Math.max(0,(s.meter?.range?.length||8)-2)
      s.tokenPeriod=Number(id)===last?'today':Number(id)
      render();return
    }
    case 'token-window': {
      s.tokenPeriod=id
      const want=id==='thirty'?30:7
      if(s.tokenRangeDays!==want){
        s.tokenRangeDays=want
        s.csvPreview=''
        await syncTokens(true)
        return
      }
      render();return
    }
    case 'token-source':s.tokenSource=s.tokenSource===id?'':id;render(true);return
    case 'token-csv':
      if(enabled(s)&&s.meter?.data&&!s.prefs.private){
        const kinds=s.tokenSource?[s.tokenSource]:tokenKinds(live,config.prefs,s.windows)
        s.csvPreview=buildCsvSummary(s.meter.data,kinds,s.meter.range)
        render()
      }
      return
    case 'token-csv-close': s.csvPreview=''; render(); return
    case 'token-csv-copy':
      if(s.csvPreview){
        try{
          if(!navigator.clipboard?.writeText) throw new Error('clipboard')
          await navigator.clipboard.writeText(s.csvPreview)
          toast(t('已复制脱敏 CSV','Sanitized CSV copied'))
        }catch{
          toast(t('无法复制，请手动选择文本复制','Copy unavailable · select text manually'))
        }
      }
      return
    case 'token-csv-save':
      if(s.csvPreview&&!config.prefs.private){
        await downloadBlob('\uFEFF'+s.csvPreview,'quotapip-usage-summary.csv','text/csv;charset=utf-8')
        toast(t('已保存脱敏 CSV','Sanitized CSV saved'))
      }
      return
    case 'pet':if(s.prefs.mascot)petPip();return
    case 'retry':if(a.sample)toast(t('样例不会发起请求','Demo stays offline'));else schedule(true,a);return
    case 'pin':s.prefs.pin=id;save();go('home','',true);return
    case 'quick-pin': {
      const [account,index]=id.split('~')
      const target=s.accounts.find(item=>item.id===account&&!item.hidden)
      if(!target)return
      if(Number(index)>=0&&target.rows[Number(index)])target.focus=keyOf(target.rows[Number(index)])
      s.prefs.pin=account
      save();render();toast(t('已固定到皮皮','Pinned to Pip'));return
    }
    case 'mute': {
      const pool=selected.rows[Number(id)].pool
      const muted=new Set(selected.muted)
      if(muted.has(pool))muted.delete(pool)
      else muted.add(pool)
      if(!selected.rows.some(row=>row.remaining!=null&&!muted.has(row.pool)))return
      if(selected.rows.some(row=>muted.has(row.pool)&&keyOf(row)===selected.focus)) selected.focus=null
      selected.muted=[...muted]
      save();render();return
    }
    case 'focus': {
      const k=keyOf(selected.rows[Number(id)])
      selected.focus=selected.focus===k?null:k
      save();render();return
    }
    case 'confirm-remove':await disconnect(a);return
    case 'confirm-clear':live.forEach(a=>delete a.pace);storeHistory({},true);back();return
    case 'toggle':
      a.hidden=!a.hidden
      if(a.hidden&&s.prefs.pin===a.id)s.prefs.pin=null
      save();render();schedule();return
    case 'up':case 'down':{
      const i=s.accounts.indexOf(a),j=i+(key==='up'?-1:1)
      if(i>=0&&j>=0&&j<s.accounts.length){
        s.prefs.sort='manual'
        s.accounts.splice(j,0,...s.accounts.splice(i,1));save();render()
      }
      return
    }
    }
  } finally {}
}

panel.addEventListener('click',e=>{
  const arc=e.target.closest('.share-wheel .arc[data-source]')
  if(arc){action('token-source',arc.dataset.source).catch(failure);return}
  const el=e.target.closest('button[data-do]')
  if(el && !el.disabled) action(el.dataset.do,el.dataset.id).catch(failure)
})
panel.addEventListener('change',async e=>{
  const el=e.target
  if(el.dataset.stat){
    const key=el.dataset.stat
    const value=el.value
    s.statsExport=null
    if(key==='period'){
      s.statsPeriod=value
      if(value==='custom'&&!s.statsStart){
        const range=midnights(now(),7)
        s.statsStart=dateText(range[0])
        s.statsEnd=dateText(range.at(-2))
      }
    }else if(key==='start')s.statsStart=value
    else if(key==='end')s.statsEnd=value
    else if(key==='account')s.statsAccount=value
    else if(key==='pool')s.statsPool=value
    else if(['source','tool','model','project'].includes(key))s.statsFilters={...s.statsFilters,[key]:value}
    render()
    panel.querySelector('[data-stat="'+key+'"]')?.focus({preventScroll:true})
    return
  }
  if(el.dataset.do==='import-config-file'){
    try{
      if(s.sample||storageError||s.prefs.private||s.connecting)return
      clearPreview()
      const file=el.files?.[0]
      if(!file||file.size===0||file.size>256*1024){
        toast(t('请选择非空且不超过 256 KB 的 JSON 文件','Choose a non-empty JSON file up to 256 KB'))
        return
      }
      const raw=await file.text()
      if(!panel.contains(el)||s.prefs.private||s.sample||s.connecting)return
      if(!raw.trim()||new TextEncoder().encode(raw).length>256*1024){
        toast(t('请选择非空且不超过 256 KB 的 JSON 文件','Choose a non-empty JSON file up to 256 KB'))
        return
      }
      let imported
      try{imported=loadSettings(raw)}catch{
        toast(t('设置文件格式无效，未导入','Invalid settings file · nothing imported'))
        return
      }
      s.importPrefs=portablePrefs(imported.prefs)
      render()
      panel.querySelector('[data-do="apply-config"]')?.focus()
    }catch(err){failure(err)}
    finally{el.value='';if(!s.intakePreview&&!s.importPrefs&&panel.contains(el))render()}
    return
  }
  if(el.dataset.batch){
    const k=el.dataset.batch
    if(el.checked)s.batchSelected.add(k);else s.batchSelected.delete(k)
    render()
    return
  }
  if(el.dataset.intake!==undefined){
    const idx=Number(el.dataset.intake)
    if(el.checked)s.intakeSelected.add(idx);else s.intakeSelected.delete(idx)
    render()
    return
  }
  if(el.dataset.do==='intake-file'){
    try{
      if(s.sample||storageError||s.prefs.private||s.connecting)return
      clearPreview()
      const file=el.files?.[0]
      if(!file||file.size===0||file.size>256*1024){
        toast(t('请选择非空且不超过 256 KB 的 JSON 文件','Choose a non-empty JSON file up to 256 KB'))
        return
      }
      const raw=await file.text()
      if(!panel.contains(el)||s.prefs.private||s.sample||s.connecting)return
      if(!raw.trim()||new TextEncoder().encode(raw).length>256*1024){
        toast(t('请选择非空且不超过 256 KB 的 JSON 文件','Choose a non-empty JSON file up to 256 KB'))
        return
      }
      let parsed
      try{parsed=parseIntakeConfig(raw)}catch{
        s.intakePreview=null
        s.intakeSelected=new Set()
        s.intakeResults={}
        toast(t('接入文件格式无效，未导入','Invalid intake file · nothing imported'))
        render()
        return
      }
      const planned=planIntakeImport(parsed,{connectedKinds:live.map(a=>a.kind),detected:s.detected,mac:!!s.mac,windows:!!s.windows,claudeUsageOn:claudeUsageOn()})
      s.intakePreview=planned
      s.intakeSelected=new Set(planned.entries.filter(e=>e.selectable&&e.action!=='enable-usage').map(e=>e.index))
      s.intakeResults={}
      if(!planned.entries.length)toast(t('文件中没有可导入的条目','No importable entries in file'))
      render()
    }catch(err){failure(err)}
    finally{el.value='';if(!s.intakePreview&&!s.importPrefs&&panel.contains(el))render()}
    return
  }
  const key=el.dataset.pref
  if(!key)return
  const value=el.type==='checkbox'?el.checked:el.value
  try{
    if(key==='login')s.login=await invoke('launch_at_login',{enabled:value})
    else{
      if(key==='history'&&!value&&!s.sample)live.forEach(a=>delete a.pace)
      if(key==='tokens'&&!value)Object.assign(s.prefs,{claudeLocalTokens:false,claudeLogsOnly:false})
      if(key==='claudeLocalTokens'&&!value&&s.prefs.claudeLogsOnly)Object.assign(s.prefs,{tokens:false,claudeLogsOnly:false})
      if(key==='private')clearPreview()
      if(key==='private' && !value) resetAlertBaseline(live)
      s.prefs[key]=['interval','threshold','expiryAlertHours','cooldown','spikeMultiple'].includes(key)?Number(value):value
      save()
      if(!s.sample && key==='interval')schedule()
      if(!s.sample && key==='expiryAlertHours')checkExpiryAlerts()
      if(!s.sample && key==='globalHotkeys' && s.mac)invokeIfNative('set_hotkeys',{enabled:!!value})
      if(!s.sample && ['private','tokens','claudeLogsOnly','claudeLocalTokens'].includes(key))syncTokens(key==='claudeLocalTokens').catch(failure)
    }
  } catch(e){failure(e)}
  render()
})
panel.addEventListener('submit',async e=>{
  e.preventDefault()
  if(s.connecting || s.sample)return
  const form=e.target
  const label=form.elements.label.value.trim().slice(0,36)
  if(form.id==='grant'){
    const old=live.find(a=>a.id===s.selected)
    const date=form.elements.expires.value
    try {
      if(!label) throw new Error('grant')
      const grant=grantRecord(old?.id||crypto.randomUUID(),uniqueLabel(live,'grant',label,old),{
        amount:form.elements.amount.value.trim(),currency:form.elements.currency.value,
        initial:form.elements.initial.value.trim(),source:form.elements.source.value.trim(),
        received:form.elements.received.value,limits:form.elements.limits.value.trim(),
        cash:form.elements.cash.value?form.elements.cash.value==='yes':undefined,
        expires:date?new Date(date).getTime()/1000:null,at:now()
      })
      const next=old?live.map(a=>a===old?{...grant,hidden:a.hidden}:a):[...live,grant]
      if(storageError)throw new Error('storage')
      localStorage.setItem(SETTINGS,snapshot(next,s.prefs))
      live.splice(0,live.length,...next)
      go('home','',true)
    }catch(err){form.querySelector('.form-error').textContent=issue(err.message==='grant'?'grant':'storage')}
    return
  }
  if(form.id==='rename'){
    const a=live.find(a=>a.id===s.selected)
    a.label=uniqueLabel(live,a.kind,label,a)
    try{save();back()}catch{toast(issue('storage'))}
    return
  }
  if(!native || storageError){form.querySelector('.form-error').textContent=issue(native?'storage':'browser');return}
  const kind=s.selected
  const cli=providers[kind].cli
  let id=kind,rows=[]
  s.connecting=true
  const submit=form.querySelector('[type=submit]')
  submit.disabled=true
  const title=submit.textContent
  submit.textContent=t('正在验证…','Checking…')
  form.querySelector('.form-error').textContent=''
  try{
    if(cli){
      await connectLocalKind(kind,label)
    }else{
      const field=form.elements.secret
      const request=invoke('connect',{kind,secret:field.value})
      field.value=''
      ;[id,rows]=await request
      const a={id,kind,label:uniqueLabel(live,kind,label),rows:[]}
      live.push(a)
      try{save()}catch{
        live.pop()
        await invoke('forget',{id,kind})
        throw 'storage'
      }
      received(a,rows)
      syncTokens().catch(failure)
    }
    s.connecting=false
    go('home','',true)
  }catch(err){
    s.connecting=false
    submit.disabled=false
    submit.textContent=title
    form.querySelector('.form-error').textContent=issue(String(err).split(':')[0])
  }
})
panel.addEventListener('compositionstart',()=>{isComposing=true})
panel.addEventListener('compositionend',()=>{isComposing=false})
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if((s.page==='plan'&&s.budgetEdit)||isComposing || e.isComposing || e.keyCode===229) return
    back()
    return
  }
  if(!storageError && !isComposing && !e.isComposing && !e.target?.matches?.('input,textarea,select') && (e.metaKey||e.ctrlKey)){
    const k=e.key.toLowerCase()
    if(k==='p'){e.preventDefault();action('toggle-private').catch(failure);return}
    if(k==='r'&&!e.shiftKey){e.preventDefault();action('refresh').catch(failure);return}
    if(e.key===','){e.preventDefault();go('settings','',true);return}
  }
  if(s.page==='tokens' && (e.key==='ArrowLeft'||e.key==='ArrowRight') && s.meter?.range?.length && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target?.matches?.('input,textarea,select')){
    const count=s.meter.range.length-1
    const cur=Number.isInteger(s.tokenPeriod)?s.tokenPeriod:count-1
    const next=Math.max(0,Math.min(count-1,cur+(e.key==='ArrowLeft'?-1:1)))
    s.tokenPeriod=next===count-1?'today':next
    render()
  }
})
window.addEventListener('focus',()=>{schedule();updateView()})
window.addEventListener('online',()=>scheduleStaggered())

async function start(){
  render(true)
  if(storageError){toast(issue('storage'));return}
  if(native){
    let options=null
    try{options=await invoke('desktop_options')}catch(err){failure(err)}
    s.mac=!!options?.mac
    s.windows=!!options?.windows
    s.nativeExport=options?.nativeExport===true
    s.localMeters=options?.localMeters===true
    s.proxy=options?.proxyDetected===true
    try{
      const saved=await invoke('trends_load')
      if(isValidHistory(saved)&&Object.keys(saved).length&&!Object.keys(s.history).length){
        s.history=saved
        try{localStorage.setItem(HISTORY,JSON.stringify(saved))}catch{}
      }
    }catch{}
    if(config.prefs.tokens==null)config.prefs.tokens=false
    if(s.mac&&options?.links){
      try{
        const next=enroll(live,options.links)
        const prefs={...config.prefs,orb:true,onboarded:true}
        if(!localStorage.getItem(SETTINGS))prefs.lang='zh'
        localStorage.setItem(SETTINGS,snapshot(next,prefs))
        live.splice(0,live.length,...next)
        Object.assign(config.prefs,prefs)
        await invoke('complete_links',{id:options.links.opus})
      }catch(err){failure(err)}
    }
    if(s.mac&&live.length)s.page='glance'
    if(s.mac&&config.prefs.globalHotkeys)invokeIfNative('set_hotkeys',{enabled:true})
    await window.__TAURI__.event.listen('action',({payload})=>{
      if(payload==='settings')go('settings','',true)
      else if(payload==='open')go('home','',true)
      else if(payload==='toggle-private')action('toggle-private').catch(failure)
      else if(payload==='tokens'&&enabled(s)){
        s.tokenExact=false
        s.tokenSource=''
        s.tokenPeriod='today'
        s.tokenRangeDays=7
        go('tokens','',true)
        syncTokens().catch(failure)
      }
      else if(payload==='glance'&&s.mac&&!s.sample)go(live.length?'glance':'home','',true)
      else if(payload==='blur-glance'&&s.page==='glance')invokeIfNative('hide',{fromBlur:true})
      else if(payload==='orb-toggle'||payload==='orb-hide'){
        config.prefs.orb=payload==='orb-toggle'&&!config.prefs.orb
        try{localStorage.setItem(SETTINGS,snapshot(live,config.prefs))}catch{toast(issue('storage'))}
        updateView()
        if(s.page==='settings')render()
      }
      else if(payload==='orb-reset'){
        if(s.mac&&native)invokeIfNative('orb_reset')
        toast(t('已恢复浮球默认位置','Pip position reset'))
      }
      else if(payload==='wake'){
        scheduleStaggered()
      }
      else if((payload==='orb-prev'||payload==='orb-next')&&!s.sample){
        config.prefs.pin=cyclePin(live,config.prefs.pin,payload==='orb-next'?1:-1)
        try{save()}catch{toast(issue('storage'))}
        updateView()
      }
      else if(payload==='refresh')schedule(true)
      else if(payload==='shown'){schedule();updateView()}
    })
    try{s.login=await invoke('launch_at_login',{enabled:null})}catch{toast(issue('startup'))}
    try{await detect()}catch(err){failure(err)}
  }
  tick()
}
start().catch(failure)
