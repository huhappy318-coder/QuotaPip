import {t,zh,time,esc} from './labels.js'
import {providers} from './model.js'
import {landscape,icon} from './art.js'
import {tokenKinds,tokenDays,sumUsage,dailyStats,compactTokens,shareLabel,mergeProjects} from './tokens.js'

const format=n=>n==null?'—':n.toLocaleString('en-US')
const day=at=>new Date(at*1000).toLocaleDateString(zh?'zh-CN':'en-US',{month:'short',day:'numeric'})
const name=k=>k==='agy'?t('反重力','Antigravity'):k==='claude'?'Claude Code':providers[k].name
export function enabled(s){
  return (s.mac||s.windows)&&s.prefs.tokens===true&&!s.prefs.private&&!s.sample&&tokenKinds(s.accounts,s.prefs,s.windows).length>0
}

export function todayText(s,kind){
  if(!enabled(s))return ''
  const m=s.meter
  if(m?.failed)return t('用量读取失败','Token check failed')
  if(!m?.data)return t('正在统计 Token…','Counting tokens…')
  const count = Math.max(1, (m.range?.length || 8) - 1)
  const u=sumUsage(m.data,kind?[kind]:tokenKinds(s.accounts,s.prefs,s.windows),[count-1])
  return u.total==null?t('今日暂无 Token 记录','No tokens recorded today'):
    t('今日 ','Today ')+compactTokens(u.total,zh)+' '+t('Token','tokens')+(u.partial?t(' · 部分',' · Partial'):'')
}

export function pet(s){
  const title=t('摸摸皮皮','Pet Pip')
  return s.prefs.mascot?`<button class="pet-target" data-do="pet" aria-label="${title}" title="${title}">
    <span aria-hidden="true" class="pet-heart">♥</span></button>`:''
}

export function shortcut(s,kind=''){
  if(!enabled(s)||kind&&!tokenKinds(s.accounts,s.prefs,s.windows).includes(kind))return ''
  return `<button class="token-shortcut" data-do="tokens" data-id="${kind}">
    ${icon('chart',16)}<b>${todayText(s,kind)}</b><span>${t('仅本机','Local')}</span>${icon('right',14)}</button>`
}

export function glancePlot(s){
  if(!enabled(s)||!s.meter?.data)return ''
  const count=Math.max(0,(s.meter.range?.length||8)-1)
  const start=Math.max(0,count-7)
  const values=Array.from({length:Math.min(7,count)},(_,i)=>sumUsage(s.meter.data,tokenKinds(s.accounts,s.prefs,s.windows),[start+i]).total)
  if(values.every(n=>n==null))return ''
  const peak=Math.max(1,...values)
  return `<svg class="glance-plot" viewBox="0 0 46 26" aria-hidden="true">${values.map((n,i)=>{
    const h=n===null?0:Math.max(1,n/peak*23)
    return n==null?`<circle cx="${i*7+2}" cy="24" r="1" fill="currentColor"/>`:
      `<rect x="${i*7}" y="${25-h}" width="4" height="${h}" rx="2" fill="currentColor" opacity="${i===values.length-1?1:.45}"/>`
  }).join('')}</svg>`
}

function seriesValues(data,kinds,count){
  return Array.from({length:count},(_,i)=>sumUsage(data,kinds,[i]).total)
}

// Each day is independently selectable. The hollow marker means no record.
function tokenBars(range,totals,selected){
  const count=totals.length
  const last=count-1
  const peak=Math.max(1,...totals)
  if(count>7){
    const bars=totals.map((n,i)=>{
      const at=range[i]
      const h=n>0?Math.max(2,n/peak*46):0
      const tip=day(at)+' · '+(n==null?t('暂无记录','No record'):format(n)+' Token')
      const active=selected.includes(i)
      const mark=n===null?'<circle class="tb-miss" cx="4" cy="46" r="1.6"/>':n===0?
        '<path class="tb-zero" d="M1 48H7"/>':
        `<rect class="tb-fill" x="1" y="${49-h}" width="6" height="${h}" rx="2"/>`
      return `<button class="tb-bar30" data-do="token-day" data-id="${i}" aria-pressed="${active}" aria-label="${esc(tip)}" title="${esc(tip)}">
        <svg width="8" height="50" viewBox="0 0 8 50" aria-hidden="true">${mark}</svg></button>`
    })
    const ticks=[0,Math.floor(count/3),Math.floor(count*2/3),last].map(idx=>{
      const d=new Date(range[idx]*1000)
      return `<span>${idx===last?t('今天','Today'):`${d.getMonth()+1}/${d.getDate()}`}</span>`
    }).join('')
    return `<div class="tb-chart30" role="group" aria-label="${t('最近三十天','Last 30 days')}">${bars.join('')}</div>
      <div class="tb-ticks" aria-hidden="true">${ticks}</div>`
  }
  const bars=totals.map((n,i)=>{
    const at=range[i]
    const h=n>0?Math.max(2,n/peak*49):0
    const tip=day(at)+' · '+(n==null?t('暂无记录','No record'):format(n)+' Token')
    const date=new Date(at*1000)
    const label=i===last?t('今天','Today'):`${date.getMonth()+1}/${date.getDate()}`
    const mark=n===null?'<circle class="tb-miss" cx="12" cy="46" r="2.5"/>':n===0?
      '<path class="tb-zero" d="M7 49H17"/>':
      `<rect class="tb-fill" x="3" y="${50-h}" width="18" height="${h}" rx="${Math.min(5,h/2)}"/>`
    return `<button class="tb-day" data-do="token-day" data-id="${i}" aria-pressed="${selected.includes(i)}"
        aria-label="${esc(tip)}" title="${esc(tip)}"><b>${compactTokens(n,zh,true)}</b>
        <svg width="24" height="50" viewBox="0 0 24 50" aria-hidden="true">${mark}</svg>${label}</button>`
  })
  return `<div class="tb-chart" role="group" aria-label="${t('最近七天','Last seven days')}">${bars.join('')}</div>`
}

function distribution(items,total,pick){
  let offset=0
  const arcs=items.map(({k,item})=>{
    if(!item.total||!total)return ''
    const portion=item.total/total*100
    const start=offset
    offset+=portion
    const tip=name(k)+' · '+shareLabel(item.total,total)+' · '+format(item.total)+' Token'
    return `<circle class="arc ${k}" data-source="${k}" cx="56" cy="56" r="44"
      pathLength="100" stroke-dasharray="${portion} ${100-portion}" stroke-dashoffset="${-start}"
      opacity="${!pick||k===pick?1:.25}"><title>${esc(tip)}</title></circle>`
  })
  const active=items.find(x=>x.k===pick)
  const valid=items.filter(x=>x.item.total!=null)
  const highest=valid.reduce((a,b)=>!a||a.item.total<b.item.total?b:a,null)
  const focus=active||highest
  const label=focus?name(focus.k):t('暂无记录','No record')
  const share=shareLabel(focus?.item.total,total)
  return `<div class="share-wheel">
    <svg viewBox="0 0 112 112" aria-hidden="true"><g transform="rotate(-90 56 56)" fill="none" stroke-width="14">
      <circle cx="56" cy="56" r="44" stroke="var(--hover)"/>${arcs.join('')}</g></svg>
    <span><b>${esc(share)}</b><small>${label}</small></span></div>`
}

function sourceNote(kind,report,v,range){
  if(report?.partial)return t('部分记录未能读取','Incomplete records')
  if(v.total!=null)return ''
  if(report?.last && report.last<range[0])return t('最近记录 ','Last seen ')+day(report.last)
  if(kind==='deepseek'&&!report?.last)return t('仅有余额','Balance only')
  if(kind==='opus'&&!report?.last)return t('仅有赠额','Credit only')
  return t('暂无记录','No record')
}

export function tokenPage(s){
  const m=s.meter
  if(!enabled(s)||m?.failed||!m?.data){
    const msg=!enabled(s)?t('本机统计已暂停','Local tracking paused'):m?.failed?t('没能读到用量记录','Couldn’t read local counters'):todayText(s)
    return `<div class="empty">${icon('chart',30)}<b>${msg}</b>
      ${m?.failed&&enabled(s)?`<button class="outline" data-do="token-retry">${t('重试','Try again')}</button>`:''}</div>`
  }
  const count=Math.max(0,(m.range?.length||8)-1)
  const kinds=tokenKinds(s.accounts,s.prefs,s.windows)
  const pick=kinds.includes(s.tokenSource)?s.tokenSource:''
  const scope=pick?[pick]:kinds
  const period=s.tokenPeriod??'today'
  const selected=tokenDays(m.range,period)
  const current=sumUsage(m.data,scope,selected)
  const totals=seriesValues(m.data,scope,count)
  const stats=dailyStats(m.data,scope,m.range)
  const segments=[['today',t('今天','Today')],['week',t('本周','This week')],['seven',t('近 7 天','7 days')],['thirty',t('近 30 天','30 days')]]
  const when=Number.isInteger(period)?day(m.range[period]):(segments.find(([p])=>p===period)?.[1]||t('今天','Today'))
  const show=n=>s.tokenExact?format(n):compactTokens(n,zh)
  const headline=show(current.total)
  const toggle=s.tokenExact?t('用万、亿简写','Show compact numbers'):t('查看精确数字','Show exact counts')
  const breakdown=[[t('输入','Input'),current.input],[t('输出','Output'),current.output],[t('缓存命中','Cache hits'),current.cached]]
  const items=kinds.map(k=>({k,item:sumUsage(m.data,[k],selected)}))
  const grand=sumUsage(m.data,kinds,selected).total
  const rows=items.map(({k,item})=>{
    const note=sourceNote(k,m.data[k],item,m.range)
    const tip=item.total==null?note:format(item.total)+' Token'
    return `<button data-do="token-source" data-id="${k}" class="token-source ${k}" aria-pressed="${pick===k}" title="${esc(tip)}">
      <i></i><b>${name(k)}</b>${item.total==null?`<small class="no-usage">${esc(note)}</small>`:
        `<strong>${item.partial?'≈ ':''}${show(item.total)}</strong><small>${esc(shareLabel(item.total,grand))}</small>`}</button>`
  })
  const sub=pick?name(pick):t('本机合计','On this Mac')
  const source=pick==='agy'?t('按已完成的本机调用统计，包含缓存读取。','Completed local calls, including cached reads.'):
    pick==='grok'?t('Grok CLI 按每轮结束时间归类。','Grok CLI turns by completion time.'):
    pick==='codex'?t('按 Codex 本机的用量事件统计。','From local Codex usage events.'):
    pick==='claude'?t('仅统计本机 Claude Code 通用模型日志，不与 Opus 5.5 重复计算。','Local Claude Code logs for general Claude models only; never overlaps Opus 5.5.'):
    ['deepseek','opus'].includes(pick)?t('只统计本机工具中可识别的模型用量。余额和赠额不参与换算。','Identified local model records only. Balances and grants are excluded.'):
    t('汇总本机不同登录的记录，输入已含缓存命中。','All local logins · Input includes cache hits.')
  const avgCompact=stats.avgComplete?compactTokens(stats.avgComplete.value,zh):''
  const avgLabel=stats.avgComplete?t(`${stats.avgComplete.days}日均 ${avgCompact}`,`${stats.avgComplete.days}d avg ${avgCompact}`):''
  const fullAvg=stats.avgComplete?t(`${stats.avgComplete.days} 日均值 ${format(stats.avgComplete.value)} Token`,`Average (${stats.avgComplete.days} complete days): ${format(stats.avgComplete.value)} tokens`):''
  const peakDate=stats.peak?new Date(stats.peak.at*1000):null
  const peakMd=peakDate?`${peakDate.getMonth()+1}/${peakDate.getDate()}`:''
  const peakCompact=stats.peak?compactTokens(stats.peak.total,zh):''
  const fullPeak=stats.peak?t(`峰值 ${day(stats.peak.at)} · ${format(stats.peak.total)} Token`,`Peak ${day(stats.peak.at)} · ${format(stats.peak.total)} tokens`):''
  const peakBtn=stats.peak&&stats.peak.total>0?`<button class="link" data-do="token-day" data-id="${stats.peak.index}" title="${esc(fullPeak)}">${t(`峰值 ${peakMd} · ${peakCompact}`,`Peak ${peakMd} · ${peakCompact}`)}</button>`:''
  const ydayPct=stats.yesterdayCompare?.deltaPct!=null?`${stats.yesterdayCompare.deltaPct>=0?'+':''}${stats.yesterdayCompare.deltaPct}%`:''
  const ydayFull=stats.yesterdayCompare?.yesterdayFull!=null?compactTokens(stats.yesterdayCompare.yesterdayFull,zh):''
  const ydayLabel=stats.yesterdayCompare?.yesterdaySameTime!=null
    ?(stats.yesterdayCompare.zeroBase?t('昨为0','vs yday 0'):t(`较昨同期 ${ydayPct}`,`vs yday ${ydayPct}`))
    :(stats.yesterdayCompare?.yesterdayFull!=null?t(`昨全天 ${ydayFull}`,`Yday ${ydayFull}`):'')
  const fullYday=stats.yesterdayCompare?.yesterdaySameTime!=null
    ?(stats.yesterdayCompare.zeroBase
      ?t('较昨日同期 · 昨日同期为 0','vs yesterday same time · 0 base')
      :t(`较昨日同期 ${ydayPct}（昨日同期 ${format(stats.yesterdayCompare.yesterdaySameTime)} Token）`,`vs yesterday same time ${ydayPct} (${format(stats.yesterdayCompare.yesterdaySameTime)} tokens)`))
    :(stats.yesterdayCompare?.yesterdayFull!=null?t(`昨天全天 ${format(stats.yesterdayCompare.yesterdayFull)} Token`,`Yesterday full day: ${format(stats.yesterdayCompare.yesterdayFull)} tokens`):'')
  const isSingleDay=Number.isInteger(period)
  const projects=s.prefs.private?[]:mergeProjects(m.data,scope)
  const projectScopeLabel=count>7?t('近 30 天','30d'):t('近 7 天','7d')
  const projectHtml=!s.prefs.private&&projects.length>0
    ?`<details class="token-projects"><summary>${t('按项目分布','By project')} · ${projectScopeLabel} (${projects.length})</summary><div class="project-list">${projects.map(p=>`<div class="project-row"><span title="${esc(p.name)}">${esc(p.name)}</span><strong>${show(p.total)}</strong></div>`).join('')}</div></details>`
    :''
  return `<div class="periods">${segments.map(([k,label])=>`<button data-do="token-window" data-id="${k}" aria-pressed="${period===k}">${label}</button>`).join('')}</div>
    <div class="token-hero ${headline.length>12?'big-total':''}">
      ${s.prefs.mascot?landscape('full',true):''}
      <span>${sub} · ${when}${isSingleDay?` <button class="link" data-do="token-window" data-id="${count>7?'thirty':'seven'}">${t('返回整段','All days')}</button>`:''}</span>
      <button class="token-amount" data-do="token-precision" aria-pressed="${!!s.tokenExact}" title="${esc(toggle+' · '+format(current.total))}" ${current.total==null?'disabled':''}>
        <strong>${headline}</strong><span aria-hidden="true">⇄</span></button>
      <small>${current.total==null?t('暂无本机记录','No local record'):t('Token · ','tokens · ')+(current.partial?t('部分记录','Partial'):pick?t('仅本机','This Mac'):t(current.sources+' 个来源',current.sources===1?'1 source':current.sources+' sources'))}</small>
      ${pet(s)}
    </div>
    <div class="list token-data ${s.tokenExact?'exact':''}">
      <div class="token-split">${breakdown.map(([k,n])=>`<div title="${current.total==null?'':format(n)}"><small>${k}</small><b>${current.total==null?'—':show(n)}</b></div>`).join('')}</div>
      ${current.other?`<div class="unassigned">${t('另有 ','Plus ')}${show(current.other)}${t(' Token 未拆分',' unclassified tokens')}</div>`:''}
      <div class="tb-head"><b>${count>7?t('30 日用量','Last 30 days'):t('七日用量','Last 7 days')}</b><small>${sub}</small></div>
      ${tokenBars(m.range,totals,selected)}
      ${(avgLabel||peakBtn||ydayLabel)?`<div class="tb-stats">${avgLabel?`<span title="${esc(fullAvg)}">${esc(avgLabel)}</span>`:''}${ydayLabel?`<span title="${esc(fullYday)}">${esc(ydayLabel)}</span>`:''}${peakBtn}</div>`:''}
    </div>
    <h2>${t('来源占比','Source mix')} · ${when} <span class="head-actions">${pick?`<button data-do="token-source" data-id="" class="link">${t('查看全部','Show all')}</button>`:`<span class="meta">${time(m.at)}</span>`}<button class="link" data-do="token-csv" ${s.prefs.private?'disabled':''}>${t('导出 CSV','CSV')}</button></span></h2>
    <div class="list token-list ${s.tokenExact?'exact':''}">${distribution(items,grand,pick)}<div class="share-rows">${rows.join('')}</div></div>
    ${s.csvPreview?`<div class="csv-preview"><div class="between"><small>${t('预览（不含别名、路径或对话）','Preview (no aliases, paths or chats)')}</small><button class="link" data-do="token-csv-close">${t('收起','Close')}</button></div><pre class="diag-box">${esc(s.csvPreview)}</pre><div class="buttons"><button class="outline" data-do="token-csv-copy">${t('复制 CSV','Copy CSV')}</button><button class="outline" data-do="token-csv-save">${t('保存 CSV 文件','Save CSV file')}</button></div></div>`:''}
    <p class="hint token-note">${source} ${current.partial?t('部分记录未能读取。','Some records were unavailable.'):''}</p>${projectHtml}`
}
