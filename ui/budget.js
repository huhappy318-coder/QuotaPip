// Personal budgets (brief 7.3 + budget parts of 7.5).
// Three data sources, never summed across sources or currencies:
//   token  — local Token metering (facets), optionally scoped by tool/model/project
//   manual — cumulative spend the user types in for the current period
//   price  — user-entered price per 1M tokens x local metering (estimate only)
// Missing data is unknown (never treated as 0). Privacy mode hides everything
// and forbids writes; sample mode shows simulated read-only examples.
import {t,esc,issue} from './labels.js'
import {providers} from './model.js'
import {icon} from './art.js'
import {enabled} from './meter.js'
import {tokenKinds,sumUsage} from './tokens.js'

const SOURCES=['token','manual','price']
const PERIODS=['day','week','month']
const CURRENCIES=['CNY','USD','credits']
const TOOLS=['codex','claude','grok','agy','opus','deepseek']
const MAX_BUDGETS=50
const MONEY_RE=/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/
const TOKEN_RE=/^(0|[1-9]\d{0,14})$/
const ID_RE=/^[A-Za-z0-9_-]+$/
const KEY_RE=/^[0-9A-Za-z-]+$/

const pad=n=>String(n).padStart(2,'0')
const ymd=(y,m,d)=>`${y}-${pad(m+1)}-${pad(d)}`
function cleanText(v,max){
  if(typeof v!=='string')return ''
  return v.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,max)
}
const isMoneyStr=v=>typeof v==='string'&&MONEY_RE.test(v.trim())
const isTokenStr=v=>typeof v==='string'&&TOKEN_RE.test(v.trim())
// Money is stored as a decimal string and parsed to integer micro-units (1e-6)
// so arithmetic never depends on binary floating point.
export function parseMicro(v){
  if(!isMoneyStr(v))return null
  const s=v.trim();const dot=s.indexOf('.')
  const whole=dot<0?s:s.slice(0,dot)
  const frac=(dot<0?'':s.slice(dot+1)).padEnd(6,'0')
  return BigInt(whole)*1000000n+BigInt(frac||'0')
}
function groupInt(v){
  const neg=v<0n;const s=(neg?-v:v).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')
  return (neg?'-':'')+s
}
export function fmtMoney(micro,currency){
  if(micro==null)return '—'
  const neg=micro<0n;const abs=neg?-micro:micro
  const cents=(abs+5000n)/10000n
  const prefix=currency==='CNY'?'¥':currency==='USD'?'$':''
  const suffix=currency==='credits'?' credits':''
  return `${neg?'-':''}${prefix}${groupInt(cents/100n)}.${String(cents%100n).padStart(2,'0')}${suffix}`
}
export function fmtAmount(v,b){
  if(v==null)return '—'
  return b.source==='token'?groupInt(v):fmtMoney(v,b.currency)
}
function percentStr(bp){
  if(bp==null)return '—'
  const v=(Math.round(bp/10)/10).toFixed(1)
  return (v.endsWith('.0')?v.slice(0,-2):v)+'%'
}
const toolName=k=>k==='agy'?t('反重力','Antigravity'):k==='claude'?'Claude Code':(providers[k]?.name||k)
const sourceWord=src=>src==='token'?t('本机 Token','Local tokens'):src==='manual'?t('手填费用','Manual expense'):t('单价估算','Price estimate')
const periodWord=p=>p==='day'?t('每日','Daily'):p==='week'?t('每周','Weekly'):t('每月','Monthly')

export function periodKeyFor(period,nowSec){
  const d=new Date(nowSec*1000)
  if(period==='day')return ymd(d.getFullYear(),d.getMonth(),d.getDate())
  if(period==='week'){
    const monday=new Date(d.getFullYear(),d.getMonth(),d.getDate()-((d.getDay()+6)%7))
    return ymd(monday.getFullYear(),monday.getMonth(),monday.getDate())
  }
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}`
}

// Local civil-date period info. Day indexes come from s.meter.range midnights,
// so month lengths, leap years, timezones and DST days follow local dates.
export function periodInfo(s,period){
  const nowSec=Number.isFinite(s?.now)?s.now:Math.floor(Date.now()/1000)
  const d=new Date(nowSec*1000)
  const y=d.getFullYear(),m=d.getMonth(),day=d.getDate()
  let total,elapsed,key,startY,startM,startD
  if(period==='week'){
    const off=(d.getDay()+6)%7
    const monday=new Date(y,m,day-off)
    startY=monday.getFullYear();startM=monday.getMonth();startD=monday.getDate()
    total=7;elapsed=off;key=ymd(startY,startM,startD)
  }else if(period==='month'){
    startY=y;startM=m;startD=1
    total=new Date(y,m+1,0).getDate();elapsed=day-1;key=`${y}-${pad(m+1)}`
  }else{
    startY=y;startM=m;startD=day;total=1;elapsed=0;key=ymd(y,m,day)
  }
  const range=Array.isArray(s?.meter?.range)?s.meter.range:[]
  const count=Math.max(0,range.length-1)
  const byDate=new Map()
  for(let i=0;i<count;i++){
    const at=range[i]
    if(!Number.isFinite(at))continue
    const dt=new Date(at*1000)
    byDate.set(ymd(dt.getFullYear(),dt.getMonth(),dt.getDate()),i)
  }
  const indices=[]
  for(let i=0;i<total;i++){
    const dt=new Date(startY,startM,startD+i)
    const idx=byDate.get(ymd(dt.getFullYear(),dt.getMonth(),dt.getDate()))
    if(idx!=null)indices.push(idx)
  }
  return {key,total,elapsed,daysLeft:total-elapsed,indices,complete:indices.length===elapsed+1,
    todayIdx:byDate.get(ymd(y,m,day))??null,count}
}

function normalizeBudget(raw,nowSec=null,fallbackId=''){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
  const source=raw.source
  if(!SOURCES.includes(source)||!PERIODS.includes(raw.period))return null
  const limit=typeof raw.limit==='string'?raw.limit.trim():''
  if(source==='token'?!(isTokenStr(limit)):!(isMoneyStr(limit)))return null
  let currency=null
  if(source!=='token'){
    currency=raw.currency==null||raw.currency===''?'CNY':raw.currency
    if(!CURRENCIES.includes(currency))return null
  }
  let reserve=raw.reserve==null||raw.reserve===''?null:raw.reserve
  if(reserve!=null){
    if(typeof reserve!=='string')return null
    reserve=reserve.trim()
    if(source==='token'?!(isTokenStr(reserve)):!(isMoneyStr(reserve)))return null
  }
  if(reserve==null)reserve='0'
  const units=source==='token'?BigInt:parseMicro
  if(units(limit)<=0n||units(reserve)>units(limit))return null
  let threshold=80
  if(raw.threshold!=null&&raw.threshold!==''){
    if(!Number.isInteger(raw.threshold)||raw.threshold<1||raw.threshold>100)return null
    threshold=raw.threshold
  }
  let tool=null
  if(raw.tool!=null&&raw.tool!==''){
    if(!TOOLS.includes(raw.tool))return null
    tool=raw.tool
  }
  const model=cleanText(raw.model,48)||null
  const project=cleanText(raw.project,64)||null
  let manualSpent=null,manualKey=null
  if(source==='manual'){
    if(raw.manualSpent!=null&&raw.manualSpent!==''&&!isMoneyStr(raw.manualSpent))return null
    const ms=typeof raw.manualSpent==='string'&&isMoneyStr(raw.manualSpent)?raw.manualSpent.trim():null
    const mk=typeof raw.manualKey==='string'&&KEY_RE.test(raw.manualKey.trim())?raw.manualKey.trim():null
    if(ms!=null&&mk!=null&&!(nowSec!=null&&mk!==periodKeyFor(raw.period,nowSec))){
      manualSpent=ms;manualKey=mk
    }
  }
  let pricePerMillion=null
  if(source==='price'){
    if(!isMoneyStr(raw.pricePerMillion)||parseMicro(raw.pricePerMillion)<=0n)return null
    pricePerMillion=raw.pricePerMillion.trim()
  }
  let id=cleanText(raw.id,64)
  if(!ID_RE.test(id))id=cleanText(fallbackId,64)
  if(!ID_RE.test(id))return null
  return {
    id,name:cleanText(raw.name,36),source,period:raw.period,limit,currency,reserve,
    threshold,active:raw.active!==false,tool,model,project,manualSpent,manualKey,pricePerMillion
  }
}

export function cleanBudgets(value,nowSec=null){
  if(!Array.isArray(value))return []
  const out=[],seen=new Set()
  value.slice(0,MAX_BUDGETS).forEach((raw,i)=>{
    const b=normalizeBudget(raw,nowSec,`budget-${i+1}`)
    if(!b||seen.has(b.id))return
    seen.add(b.id);out.push(b)
  })
  return out
}

function facetTokens(s,b,indices){
  if(!enabled(s))return {tokens:null,partial:false,reason:'off'}
  const meter=s.meter||{}
  if(meter.failed||!meter.data||typeof meter.data!=='object')return {tokens:null,partial:false,reason:'nodata'}
  const allowed=tokenKinds(s.accounts,s.prefs,s.windows)
  const kinds=b.tool?allowed.filter(k=>k===b.tool):allowed
  if(kinds.length===0)return {tokens:null,partial:false,reason:'off'}
  if(b.model==null&&b.project==null){
    const u=sumUsage(meter.data,kinds,indices)
    if(u.total==null)return {tokens:null,partial:u.partial,reason:'norecord'}
    return {tokens:BigInt(u.total),partial:u.partial,reason:''}
  }
  // Filtered scopes need complete facets. cacheWrite/cached are already in
  // input, and `events` never multiplies usage (duplicate facets just sum).
  const want=new Set(indices)
  const count=Math.max(0,(meter.range?.length||1)-1)
  let total=0n,partial=false,matched=false
  for(const kind of kinds){
    const report=meter.data[kind]
    if(!report){partial=true;continue}
    if(report.partial)partial=true
    if(report.facet_partial===true||!Array.isArray(report.facets))return {tokens:null,partial:true,reason:'facet'}
    for(const f of report.facets){
      if(!f||typeof f!=='object'||!Number.isSafeInteger(f.day)||f.day<0||f.day>=count)continue
      if(!want.has(f.day))continue
      const {input,output,cached,other=0,events}=f
      if(!TOOLS.includes(f.tool)||!Number.isSafeInteger(events)||events<1||
         ![input,output,cached,other].every(n=>Number.isSafeInteger(n)&&n>=0)||cached>input){
        partial=true;continue
      }
      if(b.model!=null&&f.model!==b.model)continue
      if(b.project!=null&&f.project!==b.project)continue
      matched=true
      total+=BigInt(input)+BigInt(output)+BigInt(other)
    }
  }
  if(!matched)return {tokens:null,partial,reason:'norecord'}
  return {tokens:total,partial,reason:''}
}

function tokensToMicro(tokens,pricePerMillion){
  const price=parseMicro(pricePerMillion)
  if(price==null)return null
  return (tokens*price+500000n)/1000000n
}

export function budgetCalc(s,b){
  const p=periodInfo(s,b.period)
  const isToken=b.source==='token'
  const limit=isToken?BigInt(b.limit):parseMicro(b.limit)
  const reserve=isToken?BigInt(b.reserve):parseMicro(b.reserve)
  let used=null,tokens=null,reason='',partial=b.source!=='manual'&&!p.complete
  if(b.source==='manual'){
    if(b.manualSpent!=null&&b.manualKey===p.key)used=parseMicro(b.manualSpent)
    else reason='manual'
  }else{
    if(b.source==='price'&&!b.pricePerMillion)reason='price'
    else{
      const r=facetTokens(s,b,p.indices)
      partial=partial||r.partial;reason=r.reason;tokens=r.tokens
      if(tokens!=null)used=isToken?tokens:tokensToMicro(tokens,b.pricePerMillion)
    }
  }
  const remaining=used==null||limit==null?null:limit-used
  const usable=remaining==null||reserve==null?null:remaining-reserve
  let percentBp=null
  if(used!=null&&limit!=null&&limit>0n){
    const bp=(used*10000n)/limit
    percentBp=bp>999900n?999900:Number(bp)
  }
  const suggested=used==null||partial||usable==null?null:(usable>0n?usable/BigInt(p.daysLeft):0n)
  let status='ok'
  if(used==null)status='unknown'
  else if((limit!=null&&used>limit)||(limit===0n&&used>0n))status='over'
  else if(usable!=null&&usable<=0n)status='reserve'
  else if(percentBp!=null&&percentBp>=b.threshold*100)status='warn'
  // Trend only from real complete days in this period (today excluded):
  // at least 3 recorded complete days, never invented data.
  let projected=null,trendDays=0
  if(used!=null&&tokens!=null&&p.complete&&!partial){
    const vals=[]
    for(const idx of p.indices){
      if(idx===p.todayIdx)continue
      const r=facetTokens(s,b,[idx])
      if(r.tokens!=null&&!r.partial)vals.push(r.tokens)
    }
    if(vals.length>=3){
      trendDays=vals.length
      const avg=vals.reduce((a,v)=>a+v,0n)/BigInt(vals.length)
      const today=facetTokens(s,b,[p.todayIdx]).tokens??0n
      const projTokens=tokens+avg*BigInt(p.daysLeft-1)+(today<avg?avg-today:0n)
      projected=isToken?projTokens:tokensToMicro(projTokens,b.pricePerMillion)
    }
  }
  return {period:p,used,limit,reserve,remaining,usable,percentBp,suggested,projected,trendDays,
    status,partial,reason,tokens}
}

function autoTitle(b){
  return `${periodWord(b.period)} · ${sourceWord(b.source)}${b.source==='token'?'':` · ${b.currency}`}`
}
function displayTitle(b){return b.name||autoTitle(b)}
function scopeLabel(b){
  const parts=[b.tool?toolName(b.tool):t('全部来源','All sources')]
  if(b.model)parts.push(t(`模型 ${b.model}`,`Model ${b.model}`))
  if(b.project)parts.push(t(`项目「${b.project}」`,`Project “${b.project}”`))
  return parts.join(' · ')
}
function reasonNote(b,c){
  if(c.reason==='manual')return t('尚未填写本期累计支出，请重新记录；上期填写不会沿用，留空表示未知（不是 0）。','Enter this period’s cumulative spend — previous periods are not reused, and empty means unknown, not zero.')
  if(c.reason==='price')return t('尚未填写每百万 Token 单价。','Price per 1M tokens not set.')
  if(c.reason==='facet')return t('分项记录不完整，暂不能准确计算此预算。','Breakdown records are incomplete, so this budget can’t be calculated accurately yet.')
  if(c.reason==='off')return t('本机 Token 统计未开启或该来源不可用。','Local token tracking is off, or this source is unavailable.')
  if(c.reason==='nodata')return t('正在统计本机用量…','Counting local usage…')
  if(c.reason==='norecord')return t('正在积累使用数据，暂无可用的本机记录。','Accumulating usage data — no local record yet.')
  return ''
}
function btn(action,text,glyph='',cls='outline',id='',disabled=false){
  return `<button class="${cls}" data-do="${action}" data-id="${esc(id)}" ${disabled?'disabled':''} aria-label="${esc(text)}" title="${esc(text)}">${glyph?icon(glyph,14):''}${esc(text)}</button>`
}
function meterHtml(b,c){
  const pct=c.percentBp==null?(c.used!=null&&c.limit===0n&&c.used>0n?100:0):Math.min(100,Math.floor(c.percentBp/100))
  const cls=c.status==='over'?' empty':(c.status==='warn'||c.status==='reserve')?' low':''
  const label=`${esc(displayTitle(b))} · ${percentStr(c.percentBp)}`
  return `<span class="meter${cls}" role="img" aria-label="${label}"><i style="width:${pct}%"></i></span>`
}
function row(label,value,cls=''){
  return `<div class="bdg-row${cls?' '+cls:''}"><span>${esc(label)}</span><b>${esc(value)}</b></div>`
}

function cardHtml(s,b){
  if(s.budgetEdit===b.id)return editForm(s,b)
  const c=budgetCalc(s,b)
  const over=c.status==='over'
  const rows=[
    row(t('本期预算','Budget'),fmtAmount(c.limit,b)),
    row(t('已经使用','Used'),c.used==null?'—':(c.partial?'≥ ':'')+fmtAmount(c.used,b)),
  ]
  if(c.remaining==null)rows.push(row(t('剩余预算','Remaining'),'—'))
  else if(over)rows.push(row(t('超支','Overspent'),fmtAmount(-c.remaining,b),'bdg-over'))
  else rows.push(row(t('剩余预算','Remaining'),fmtAmount(c.remaining,b)))
  rows.push(row(t('本期剩余','Days left'),`${c.period.daysLeft} ${t('天','days')}`))
  if(c.suggested!=null)rows.push(row(t('建议每日可用','Suggested per day'),fmtAmount(c.suggested,b),'bdg-suggest'))
  if(c.reserve!=null&&c.reserve>0n)rows.push(row(t('最低保留','Min. reserve'),fmtAmount(c.reserve,b)))
  const notes=[]
  const note=reasonNote(b,c)
  if(note)notes.push(note)
  if(c.used!=null&&c.partial)notes.push(t('仅含最近的记录，金额为已记录部分。','Only recent records are included; amounts cover recorded days only.'))
  if(c.status==='reserve')notes.push(t('已触及最低保留额度。','Minimum reserve reached.'))
  if(b.source==='manual')notes.push(t('手动填写的累计支出。','Entered manually.'))
  if(b.source==='price')notes.push(t('按你填写的单价估算，非官方账单。','Estimated from your price, not an official bill.'))
  if((b.source==='token'||b.source==='price')&&c.used!=null&&c.projected!=null)
    notes.push(t(`按 ${c.trendDays} 个完整日均值，预计本期约 ${fmtAmount(c.projected,b)}。`,`At the ${c.trendDays}-complete-day average, projected ≈ ${fmtAmount(c.projected,b)}.`))
  else if((b.source==='token'||b.source==='price')&&c.used!=null&&c.reason==='')
    notes.push(t('正在积累使用数据，暂不预测趋势。','Accumulating usage data — no trend forecast yet.'))
  const confirm=s.budgetConfirm===b.id
    ?`<div class="bdg-confirm" role="alert"><span>${t('确定删除这个预算吗？','Delete this budget?')}</span>
       ${btn('budget-delete',t('确认删除','Delete'),'trash','danger',b.id)}
       ${btn('budget-cancel',t('取消','Cancel'),'close','link',b.id)}</div>`:''
  const quick=b.source==='manual'&&b.active
    ?`<details class="bdg-more"><summary>${t('更新本期手填累计','Update manual total')}</summary>
       <div class="bdg-quick"><label class="field">${t(`本期累计支出（${b.currency}）`,`Cumulative this period (${b.currency})`)}
         <input name="budget-manual-${esc(b.id)}" type="text" inputmode="decimal" maxlength="20"
           placeholder="${esc(b.manualKey===c.period.key&&b.manualSpent!=null?b.manualSpent:'0.00')}"></label>
         ${btn('budget-manual-save',t('保存','Save'),'check','primary',b.id)}</div>
       <p class="hint">${t('换周期后需重新填写；留空表示未知，不是 0。','Re-enter after rollover; empty means unknown, not zero.')}</p></details>`:''
  return `<article class="list bdg-card">
    <div class="bdg-head"><div class="grow"><b>${esc(displayTitle(b))}</b>
      <span class="meta">${esc(periodWord(b.period))} · ${esc(scopeLabel(b))}</span></div>
      <span class="bdg-badge">${esc(b.active?sourceWord(b.source):t('已停用','Disabled'))}</span><strong class="bdg-pct">${percentStr(c.percentBp)}</strong></div>
    ${meterHtml(b,c)}
    <div class="bdg-rows">${rows.join('')}</div>
    ${notes.length?`<p class="hint bdg-notes">${notes.map(esc).join(' ')}</p>`:''}
    ${quick}${confirm}
    <div class="buttons bdg-actions">
      ${btn('budget-edit',t('编辑','Edit'),'settings','outline',b.id)}
      ${btn('budget-toggle',b.active?t('停用','Disable'):t('启用','Enable'),b.active?'minimize':'check','plain',b.id)}
      ${btn('budget-delete',t('删除','Delete'),'trash','link danger',b.id)}
    </div></article>`
}

function facetOptions(s){
  const models=new Set(),projects=new Set()
  if(enabled(s)&&s.meter?.data){
    for(const kind of tokenKinds(s.accounts,s.prefs,s.windows)){
      const facets=s.meter.data[kind]?.facets
      if(!Array.isArray(facets))continue
      for(const f of facets){
        if(!f||typeof f!=='object')continue
        const m=cleanText(f.model,48)
        if(m)models.add(m)
        const p=cleanText(f.project,64)
        if(p)projects.add(p)
      }
    }
  }
  return {models:[...models].sort(),projects:[...projects].sort()}
}
function selectRow(label,name,options,current){
  return `<label class="line setting"><span class="grow">${esc(label)}</span>
    <select name="${esc(name)}">${options.map(([v,text])=>{
      const sel=String(current??'')===String(v)?' selected':''
      return `<option value="${esc(v)}"${sel}>${esc(text)}</option>`}).join('')}</select></label>`
}
function editForm(s,b){
  const isNew=!b
  const src=SOURCES.includes(s.budgetDraftSource)?s.budgetDraftSource:(b?.source||'token')
  const kinds=enabled(s)?tokenKinds(s.accounts,s.prefs,s.windows):[]
  const toolOpts=[['',t('全部来源','All sources')],...kinds.map(k=>[k,toolName(k)])]
  if(b?.tool&&!toolOpts.some(([v])=>v===b.tool))toolOpts.push([b.tool,`${toolName(b.tool)}（${t('未启用','off')}）`])
  if(b?.tool&&!TOOLS.includes(b.tool))toolOpts.push([b.tool,b.tool])
  const {models,projects}=facetOptions(s)
  const modelOpts=[['',t('全部模型','All models')],['unknown',t('未知模型','Unknown model')],
    ...models.filter(m=>m!=='unknown').map(m=>[m,m])]
  if(b?.model&&!modelOpts.some(([v])=>v===b.model))modelOpts.push([b.model,b.model])
  const curKey=periodKeyFor(b?.period||'month',s.now)
  const manualVal=b?.source==='manual'&&b.manualKey===curKey&&b.manualSpent!=null?b.manualSpent:''
  const err=s.budgetError&&(isNew?s.budgetEdit==='new':s.budgetEdit===b.id)
    ?`<p class="form-error" role="alert">${esc(s.budgetError)}</p>`:''
  const moneyHints=src==='token'
    ?`<p class="hint">${t('选择模型或项目时只统计分项记录；记录不完整时不会给出误导性的数值。','Model/project scopes use breakdown records only; incomplete breakdowns never produce misleading numbers.')}</p>`
    :src==='price'?`<p class="hint">${t('每百万 Token 单价由你填写，仅作估算；没有计量记录时显示未知。','You set the price per 1M tokens — estimate only; unknown when there is no metering.')}</p>`
    :`<p class="hint">${t('填写本期累计支出；换周期后需重新填写，留空表示未知。','Enter this period’s cumulative spend; re-enter after rollover, empty means unknown.')}</p>`
  return `<div class="list bdg-form" aria-label="${esc(t('编辑预算','Edit budget'))}">
    <b>${esc(isNew?t('新增预算','New budget'):displayTitle(b))}</b>
    <div class="periods bdg-seg" role="group" aria-label="${esc(t('数据来源','Data source'))}">
      ${SOURCES.map(x=>`<button data-do="budget-pick-source" data-id="${x}" aria-pressed="${src===x}">${esc(sourceWord(x))}</button>`).join('')}
    </div><input type="hidden" name="budget-source" value="${src}">
    <label class="field">${t('名称（可选）','Name (optional)')}<input name="budget-name" type="text" maxlength="36" value="${esc(b?.name||'')}" placeholder="${esc(autoTitle({...b,source:src,period:b?.period||'month',currency:b?.currency||'CNY'}))}"></label>
    ${selectRow(t('周期','Period'),'budget-period',PERIODS.map(p=>[p,periodWord(p)]),b?.period||'month')}
    ${src!=='token'?selectRow(t('币种','Currency'),'budget-currency',
      CURRENCIES.map(c=>[c,c==='CNY'?t('人民币 ¥','CNY ¥'):c==='USD'?t('美元 $','USD $'):t('积分 credits','credits')]),b?.currency||'CNY'):''}
    <label class="field">${t(src==='token'?'上限（Token）':'预算上限','Limit')}
      <input name="budget-limit" type="text" inputmode="decimal" maxlength="20" value="${esc(b?.limit||'')}" placeholder="${src==='token'?'1000000':'0.00'}"></label>
    <label class="field">${t(src==='token'?'最低保留（Token）':'最低保留额度','Minimum reserve')}
      <input name="budget-reserve" type="text" inputmode="decimal" maxlength="20" value="${esc(b?.reserve||'0')}" placeholder="0"></label>
    ${src==='manual'?`<label class="field">${t('本期累计支出','Cumulative this period')}
      <input name="budget-manual" type="text" inputmode="decimal" maxlength="20" value="${esc(manualVal)}" placeholder="0.00"></label>`:''}
    ${src==='price'?`<label class="field">${t('每百万 Token 单价','Price per 1M tokens')}
      <input name="budget-price" type="text" inputmode="decimal" maxlength="20" value="${esc(b?.pricePerMillion||'')}" placeholder="0.00"></label>`:''}
    ${src!=='manual'?selectRow(t('平台','Platform'),'budget-tool',toolOpts,b?.tool||''):''}
    ${src!=='manual'?selectRow(t('模型','Model'),'budget-model',modelOpts,b?.model||''):''}
    ${src!=='manual'?`<label class="field">${t('项目（可选）','Project (optional)')}
      <input name="budget-project" type="text" maxlength="64" list="budget-projects" value="${esc(b?.project||'')}" placeholder="${t('不区分项目','Any project')}">
      <datalist id="budget-projects">${projects.map(p=>`<option value="${esc(p)}"></option>`).join('')}</datalist></label>
      <p class="hint">${t('项目名只保存在本机；留空表示不按项目区分。','Project names stay on this device; leave empty to ignore projects.')}</p>`:''}
    <label class="field">${t('提醒阈值（% 已用）','Alert at (% used)')}<input name="budget-threshold" type="text" inputmode="numeric" maxlength="3" value="${b?.threshold??80}"></label>
    <label class="line setting"><span class="grow">${t('启用此预算','Enabled')}</span>
      <input type="checkbox" name="budget-active" ${b?.active===false?'':'checked'}></label>
    ${moneyHints}${err}
    <div class="buttons">
      <button class="primary wide" data-do="budget-save" data-id="${esc(b?.id||'')}">${icon('check',14)}${esc(t('保存到本机','Save on this device'))}</button>
      ${btn('budget-cancel',t('取消','Cancel'),'close','outline')}
    </div></div>`
}

function sampleCard(title,rows,note){
  return `<article class="list bdg-card bdg-sample">
    <div class="bdg-head"><b>${esc(title)}</b><span class="bdg-badge">${esc(t('模拟','Sample'))}</span></div>
    <div class="bdg-rows">${rows.map(([k,v])=>row(k,v)).join('')}</div>
    <p class="hint">${esc(note)}</p></article>`
}
function samplePanel(){
  return `<section class="bdg" aria-label="${esc(t('个人预算','Personal budgets'))}">
    <p class="info alert">${icon('shield',16)}<span>${esc(t('样例数据（模拟，只读），不会修改你的预算。','Sample data (simulated, read-only) — your budgets are not changed.'))}</span></p>
    ${sampleCard(t('每月 · 手填费用 · CNY','Monthly · Manual · CNY'),[
      [t('本期预算','Budget'),'¥500.00'],[t('已经使用','Used'),'¥268.00'],
      [t('剩余预算','Remaining'),'¥232.00'],[t('本期剩余','Days left'),`10 ${t('天','days')}`],
      [t('建议每日可用','Suggested per day'),'¥23.20']],t('手动填写的累计支出示例。','Manual cumulative example.'))}
    ${sampleCard(t('每周 · 本机 Token','Weekly · Local tokens'),[
      [t('本期预算','Budget'),'1,000,000'],[t('已经使用','Used'),'620,000'],
      [t('剩余预算','Remaining'),'380,000'],[t('建议每日可用','Suggested per day'),'126,666']],
      t('本机统计示例。','Local metering example.'))}
  </section>`
}

export function budgetPanel(s){
  if(s?.prefs?.private){
    return `<section class="bdg" aria-label="${esc(t('个人预算','Personal budgets'))}">
      <div class="empty">${icon('private',30)}<b>${esc(t('隐私模式下不显示预算数据。','Budget data is hidden in Privacy Mode.'))}</b></div></section>`
  }
  if(s?.sample)return samplePanel()
  const budgets=cleanBudgets(s?.prefs?.budgets,s?.now)
  const head=`<h2>${esc(t('个人预算','Personal budgets'))} <span class="head-actions">
    ${btn('budget-add',t('新增预算','New budget'),'add','link','','new'===s.budgetEdit)}</span></h2>`
  const empty=!budgets.length&&s.budgetEdit!=='new'
    ?`<div class="bdg-empty">
       <p class="hint">${esc(t('按天、周或月记录本机 Token 或手动费用；不同币种和来源不会相加。','Track local tokens or manual expenses by day, week or month. Different currencies and sources are never added together.'))}</p>
       </div>`:''
  const newForm=s.budgetEdit==='new'?editForm(s,null):''
  return `<section class="bdg" aria-label="${esc(t('个人预算','Personal budgets'))}">${head}${newForm}${empty}${budgets.map(b=>cardHtml(s,b)).join('')}</section>`
}

export function expenseSummary(s){
  if(s?.prefs?.private)return ''
  const label=t('费用预算','Expense budgets')
  if(s?.sample)return `<section class="bdg-exp" aria-label="${esc(label)}"><h2>${esc(label)}</h2>
    <p class="info alert">${icon('shield',16)}<span>${esc(t('样例（模拟，只读）：¥268.00 / ¥500.00','Sample (simulated, read-only): ¥268.00 / ¥500.00'))}</span></p></section>`
  const budgets=cleanBudgets(s?.prefs?.budgets,s?.now).filter(b=>b.source!=='token')
  if(!budgets.length)return ''
  const groups=new Map()
  for(const b of budgets){
    if(!groups.has(b.currency))groups.set(b.currency,[])
    groups.get(b.currency).push(b)
  }
  const parts=[`<h2>${esc(label)}</h2>`]
  for(const currency of CURRENCIES){
    const list=groups.get(currency)
    if(!list?.length)continue
    const rows=list.map(b=>{
      const c=budgetCalc(s,b)
      const used=c.used==null?'—':fmtMoney(c.used,currency)
      const rest=c.remaining==null?'—':c.status==='over'?`${t('超支','Over')} ${fmtMoney(-c.remaining,currency)}`:`${t('剩','left')} ${fmtMoney(c.remaining,currency)}`
      return `<div class="bdg-row"><span>${esc(displayTitle(b))} <span class="meta">${esc(sourceWord(b.source))}</span></span><b>${esc(used)} / ${esc(fmtMoney(c.limit,currency))} · ${esc(rest)}</b></div>`
    }).join('')
    parts.push(`<h3 class="bdg-cur">${esc(currency)}</h3><div class="list bdg-exp-list">${rows}</div>`)
  }
  parts.push(`<p class="hint">${esc(t('按币种分别显示，不相加；估算与手填分开标注。','Shown per currency and never summed; estimates and manual entries stay separate.'))}</p>`)
  return `<section class="bdg-exp" aria-label="${esc(label)}">${parts.join('')}</section>`
}

export function budgetWarnings(s){
  if(!s||s.sample||s.prefs?.private)return []
  const out=[]
  for(const b of cleanBudgets(s.prefs?.budgets,s.now)){
    if(!b.active)continue
    const c=budgetCalc(s,b)
    if(c.used==null||c.partial)continue
    const title=displayTitle(b)
    if(c.status==='over'){
      out.push({key:`budget:${b.id}:${c.period.key}:over`,
        body:t(`「${title}」本期预算已用完（已用 ${fmtAmount(c.used,b)}，上限 ${fmtAmount(c.limit,b)}）。`,
          `“${title}” reached this period’s budget (${fmtAmount(c.used,b)} of ${fmtAmount(c.limit,b)}).`)})
    }else if(c.status==='reserve'){
      out.push({key:`budget:${b.id}:${c.period.key}:reserve`,
        body:t(`「${title}」已触及最低保留额度，剩余可用 ${fmtAmount(c.usable<0n?0n:c.usable,b)}。`,
          `“${title}” reached its minimum reserve; usable left ${fmtAmount(c.usable<0n?0n:c.usable,b)}.`)})
    }else if(c.status==='warn'&&!c.partial){
      out.push({key:`budget:${b.id}:${c.period.key}:warn`,
        body:t(`「${title}」已用 ${percentStr(c.percentBp)}，建议每日可用 ${fmtAmount(c.suggested,b)}。`,
          `“${title}” is at ${percentStr(c.percentBp)}; suggested per day ${fmtAmount(c.suggested,b)}.`)})
    }
  }
  return out
}

function fieldVal(name){
  const el=document.querySelector(`[name="${name}"]`)
  return el?el.value:''
}
// Mutates s.prefs.budgets then saves; rolls back on save failure.
function commit(s,next,ctx){
  const prev=s.prefs.budgets
  s.prefs.budgets=next
  try{ctx.save()}catch{
    s.prefs.budgets=prev
    s.budgetError=issue('storage')
    ctx.toast(issue('storage'))
    ctx.render()
    return false
  }
  return true
}
export function budgetAction(s,key,id,ctx={}){
  if(typeof key!=='string'||!key.startsWith('budget-'))return false
  const c={render:ctx.render||(()=>{}),save:ctx.save||(()=>{}),toast:ctx.toast||(()=>{})}
  if(s?.sample){
    if(key!=='budget-cancel')c.toast(t('样例模式为只读示例。','Sample mode is read-only.'))
    s.budgetEdit=null;s.budgetConfirm=null;c.render();return true
  }
  if(s?.prefs?.private){
    c.toast(t('隐私模式下不能修改预算。','Budgets can’t be changed in Privacy Mode.'))
    c.render();return true
  }
  if(!s?.prefs)return true
  const list=()=>cleanBudgets(s.prefs.budgets,s.now)
  switch(key){
    case 'budget-add':
      s.budgetEdit='new';s.budgetError='';s.budgetConfirm=null
      s.budgetDraftSource=enabled(s)?'token':'manual'
      c.render();return true
    case 'budget-pick-source':
      if(SOURCES.includes(id))s.budgetDraftSource=id
      c.render();return true
    case 'budget-edit':
      s.budgetEdit=id;s.budgetDraftSource=null;s.budgetError='';s.budgetConfirm=null;c.render();return true
    case 'budget-cancel':
      s.budgetEdit=null;s.budgetConfirm=null;s.budgetError='';c.render();return true
    case 'budget-save':{
      if(typeof document==='undefined'){c.toast(t('无法读取表单。','Can’t read the form.'));return true}
      const existing=id?list().find(b=>b.id===id):null
      const source=fieldVal('budget-source')||s.budgetDraftSource||'token'
      const period=fieldVal('budget-period')||'month'
      const manualRaw=fieldVal('budget-manual')
      const candidate={
        id:existing?.id||crypto.randomUUID(),name:fieldVal('budget-name'),source,period,
        limit:fieldVal('budget-limit'),currency:fieldVal('budget-currency')||existing?.currency||'CNY',
        reserve:fieldVal('budget-reserve')||'0',
        threshold:fieldVal('budget-threshold')===''?undefined:Number(fieldVal('budget-threshold')),
        active:document.querySelector('[name="budget-active"]').checked,
        tool:fieldVal('budget-tool')||null,model:fieldVal('budget-model')||null,
        project:fieldVal('budget-project'),
        pricePerMillion:source==='price'?fieldVal('budget-price'):null,
        manualSpent:source==='manual'&&manualRaw.trim()?manualRaw:null,
        manualKey:source==='manual'&&manualRaw.trim()?periodKeyFor(period,s.now):null
      }
      const normalized=normalizeBudget(candidate,s.now,candidate.id)
      if(!normalized||(!existing&&list().length>=MAX_BUDGETS)){
        s.budgetError=t('请检查金额、阈值与范围后重试。','Check amounts, threshold and scope, then try again.')
        c.toast(s.budgetError);return true
      }
      const next=existing?list().map(b=>b.id===existing.id?normalized:b):[...list(),normalized]
      if(commit(s,next,c)){
        s.budgetEdit=null;s.budgetError='';s.budgetConfirm=null
        c.toast(t('预算已保存到本机。','Budget saved on this device.'))
      }
      c.render();return true
    }
    case 'budget-delete':{
      if(s.budgetConfirm!==id){s.budgetConfirm=id;c.render();return true}
      const next=list().filter(b=>b.id!==id)
      if(commit(s,next,c)){
        s.budgetConfirm=null;if(s.budgetEdit===id)s.budgetEdit=null
        c.toast(t('预算已删除。','Budget deleted.'))
      }
      c.render();return true
    }
    case 'budget-toggle':{
      const next=list().map(b=>b.id===id?{...b,active:!b.active}:b)
      if(commit(s,next,c))c.toast(t('预算已更新。','Budget updated.'))
      c.render();return true
    }
    case 'budget-manual-save':{
      if(typeof document==='undefined'){c.toast(t('无法读取表单。','Can’t read the form.'));return true}
      const rec=list().find(b=>b.id===id)
      const val=fieldVal(`budget-manual-${id}`).trim()
      if(!rec){c.render();return true}
      if(!isMoneyStr(val)){
        c.toast(t('请填写正确的本期累计支出。','Enter a valid cumulative spend for this period.'))
        return true
      }
      const normalized=normalizeBudget({...rec,manualSpent:val,manualKey:periodKeyFor(rec.period,s.now)},s.now,rec.id)
      if(!normalized){c.toast(t('请检查金额后重试。','Check the amount and try again.'));c.render();return true}
      const next=list().map(b=>b.id===id?normalized:b)
      if(commit(s,next,c))c.toast(t('本期累计已更新。','This period’s total updated.'))
      c.render();return true
    }
    default:
      return true
  }
}
