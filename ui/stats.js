import {t,zh,esc,time,nameOf,metric} from './labels.js'
import {providers,keyOf,visibleReadings} from './model.js'
import {enabled} from './meter.js'
import {compactTokens,shareLabel} from './tokens.js'
import {statsContext,dateText,reportedSpend,exportUsage} from './insights.js'

const fmt=n=>n==null?'—':n.toLocaleString('en-US')
const sourceName=k=>k==='claude'?'Claude Code':providers[k]?.name||k
const num=n=>n==null?'—':compactTokens(n,zh)
const hint=text=>`<p class="hint">${esc(text)}</p>`
const btn=(action,id,text,cls='outline',disabled=false)=>`<button data-do="${action}" data-id="${esc(id)}" class="${cls}" ${disabled?'disabled':''}>${esc(text)}</button>`
function choice(field,label,options,selected){
  return `<label><small>${label}</small><select data-stat="${field}" aria-label="${label}">${options.map(([key,name])=>`<option value="${esc(key)}" ${selected===key?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`
}
const heading=(text,side='')=>`<h2>${text}<small>${side}</small></h2>`
const rangeLabel=(range,indices)=>indices.length?`${dateText(range[indices[0]])} – ${dateText(range[indices.at(-1)])}`:''
const presets=()=>[['today',t('今日','Today')],['yesterday',t('昨日','Yesterday')],['seven',t('近 7 天','Last 7 days')],['thirty',t('近 30 天','Last 30 days')],['week',t('本周','This week')],['month',t('本月','This month')],['previous',t('上月','Last month')],['custom',t('自定义','Custom')]]

function pickers(s,ctx){
  const {data,period,range,filters}=ctx
  const all=t('全部','All')
  const options=key=>{
    if(key==='source')return Object.keys(data||{}).map(k=>[k,sourceName(k)])
    const names=new Set()
    for(const report of Object.values(data||{}))for(const f of report.facets||[])if(f[key])names.add(f[key])
    return [...names].sort().map(k=>[k,key==='tool'?sourceName(k):k==='unknown'?t('未知模型','Unknown model'):k])
  }
  const dims=[['source',t('来源','Source')],['tool',t('工具','Tool')],['model',t('模型系列','Model family')],['project',t('项目','Project')]]
  const active=dims.filter(([key])=>filters[key]).length
  const inputs=[['start',t('开始日期','Start'),s.statsStart],['end',t('结束日期','End'),s.statsEnd]]
  return `<div class="stat-toolbar">
    ${choice('period',t('统计范围','Period'),presets(),period)}
    ${data?btn('stats-filters','',t('筛选','Filters')+(active?' · '+active:''),'outline'):''}
  </div>
  ${period==='custom'?`<div class="stat-fields">${inputs.map(([key,title,value])=>`<label><small>${title}</small><input type="date" data-stat="${key}" min="${dateText(range[0])}" max="${dateText(range.at(-2))}" value="${esc(value||'')}"></label>`).join('')}</div>`:''}
  ${data&&s.statsOpen?`<div class="stat-fields">${dims.map(([key,label])=>choice(key,label,[['',all],...options(key)],filters[key])).join('')}${btn('stats-reset','',t('清除筛选','Clear filters'),'link')}</div>`:''}
  ${active&&!s.statsOpen?hint(dims.map(([key])=>filters[key]&&sourceName(filters[key])).filter(Boolean).join(' · ')):''}`
}

function charts({current:c,range}){
  const peak=Math.max(1,...c.daily.map(d=>d.total||0))
  const tip=d=>dateText(range[d.day])+' · '+(d.total==null?t('无记录','No record'):fmt(d.total)+' Token')
  const bars=c.daily.map(d=>{
    const height=d.total==null?0:d.total===0?1:Math.max(3,100*d.total/peak)
    return `<button data-do="stats-day" data-id="${dateText(range[d.day])}" title="${esc(tip(d))}" aria-label="${esc(tip(d))}"><i style="height:${height}%"></i></button>`
  }).join('')
  const heat=c.daily.map(d=>{
    const alpha=d.total==null?0:.2+.8*d.total/peak
    return `<span role="img" title="${esc(tip(d))}" aria-label="${esc(tip(d))}"><i style="opacity:${alpha.toFixed(2)}"></i></span>`
  }).join('')
  const offset=(new Date(range[c.daily[0].day]*1000).getDay()+6)%7
  return `${heading(t('每日用量','Daily usage'),t('峰值 ','Peak ')+num(peak))}
    <div class="stat-box"><div class="daily-chart">${bars}</div><div class="between"><small>${dateText(range[c.daily[0].day])}</small><small>${dateText(range[c.daily.at(-1).day])}</small></div>
    ${c.daily.length>7?`<details><summary>${t('使用热力图 · 周一至周日','Heatmap · Mon–Sun')}</summary><div class="stat-heat">${'<span></span>'.repeat(offset)}${heat}</div></details>`:''}</div>`
}

function ranked(title,key,entries,c){
  if(!entries.length||!c.total)return ''
  const rows=entries.slice(0,8).map(({name,total})=>{
    const label=key==='tool'?sourceName(name):name==='unknown'?t('未知','Unknown'):name
    return `<button class="stat-rank" data-do="stats-rank" data-id="${key}-${entries.findIndex(e=>e.name===name)}" title="${esc(label)} · ${fmt(total)} Token">
        <span>${esc(label)}</span><b>${num(total)}</b><small>${shareLabel(total,c.total)}</small>
        <i style="width:${Math.min(100,100*total/c.total)}%"></i></button>`
  }).join('')
  return `${heading(title,entries.length>8?t('前 8 项','Top 8'):'')}<div class="stat-box">${rows}</div>`
}

function totals(ctx){
  const {current:c,range,change,indices}=ctx
  const items=[[t('输入','Input'),c.input],[t('输出','Output'),c.output],[t('缓存读取','Cache read'),c.cached],[t('缓存写入','Cache write'),c.cacheWrite],[t('计量事件','Meter events'),c.events],[t('有记录日均','Per active day'),c.average]]
  if(c.other)items.push([t('未拆分','Other'),c.other])
  const delta=change.available?(change.pct>0?'+':'')+change.pct+'%':'—'
  return `<article class="stat-total">
    <small>${t('本机 Token','Local tokens')} · ${c.days}/${indices.length} ${t('天有记录','days recorded')}</small>
    <strong title="${fmt(c.total)}">${fmt(c.total)}</strong>
    <small>${t('较前一等长时段','vs. preceding period')} ${delta}</small>
    <div class="stat-grid">${items.map(([title,n])=>`<div title="${fmt(n)}"><small>${title}</small><b>${num(n)}</b></div>`).join('')}</div>
    </article>
    ${hint(t('缓存已计入输入。计量事件不等于计费请求，缺失数据以 — 显示。','Input includes cache. Meter events may differ from billed requests. Missing values show as —.'))}
    ${c.partial||c.breakdownPartial?hint(t('部分记录或分组缺失，明细可能少于总量。','Partial records or breakdown. Detail may be below the total.')):''}
    ${c.total!=null?charts({current:c,range}):hint(t('所选范围暂无本机计量记录。','No local usage recorded in this selection.'))}
    ${ranked(t('模型占比','Model mix'),'model',c.models,c)}
    ${ranked(t('项目消耗','Top projects'),'project',c.projects,c)}
    ${ranked(t('工具分布','By tool'),'tool',c.tools,c)}`
}

export function spending(s,ctx){
  const out=[]
  if(s.sample||s.prefs.private)return out
  for(const a of s.accounts){
    if(a.hidden||!providers[a.kind]?.wallet||s.statsAccount&&a.id!==s.statsAccount)continue
    for(const row of visibleReadings(a)){
      if(s.statsPool&&keyOf(row)!==s.statsPool)continue
      const v=reportedSpend(a,row,s.history,ctx.range,ctx.indices)
      if(v)out.push({a,row,...v})
    }
  }
  return out
}

function accountSection(s,ctx){
  const accounts=s.accounts.filter(a=>!a.hidden&&!a.grant&&!a.sample&&!providers[a.kind].cli)
  if(!accounts.length)return ''
  const all=t('全部','All')
  const pools=new Map()
  for(const a of accounts)for(const r of visibleReadings(a))pools.set(keyOf(r),metric(r)+(r.currency?' · '+r.currency:''))
  const entries=spending(s,ctx)
  const display=entries.map(e=>{
    const max=Math.max(0.000001,...e.daily.map(d=>d.amount))
    return `<div class="stat-box"><div class="between"><b>${esc(nameOf(e.a))}</b><b>${esc(e.currency)} ${e.total}</b></div>
      <small>${time(e.from,true)} – ${time(e.to,true)}</small>
      <div class="daily-chart costs">${e.daily.map(({date,amount})=>`<span title="${date} · ${esc(e.currency)} ${amount}"><i style="height:${Math.max(1,amount/max*100)}%"></i></span>`).join('')}</div>
    </div>`
  }).join('')
  return `${heading(t('账户与费用','Accounts & costs'))}
    <div class="stat-fields">${choice('account',t('账户','Account'),[['',all],...accounts.map(a=>[a.id,nameOf(a)])],s.statsAccount||'')}
    ${choice('pool',t('额度池','Pool'),[['',all],...pools],s.statsPool||'')}</div>
    ${display}${hint(entries.length?t('服务商累计消费差额，按观察日归属。独立于本机筛选，不合并不同币种。','Change in provider spend counters by observation day. Separate from local filters and currencies.'):t('仅有余额或累计消费样本不足，无法确认时段消费。','Period spend needs two cumulative readings. A balance alone cannot show spend.'))}`
}

export function statsSection(s){
  if(s.prefs.private||s.sample)return ''
  const ctx=statsContext(s)
  const {range,indices,stale,data}=ctx
  const noData=!enabled(s)?hint(t('在设置中授权本机 Token 统计，即可查看工具、模型和项目用量。','Enable local token usage in Settings to analyze tools, models and projects.'))+btn('go','settings',t('打开设置','Open settings'),'outline wide'):
    !data&&!stale?hint(t('正在读取本机用量…','Reading local counters…')):''
  const retry=stale?hint(t('刷新失败，','Refresh failed. ')+(data?t('上次成功 ','Last success ')+time(s.meter.at,true):t('请稍后重试。','Try again later.')))+btn('token-retry','',t('重试','Retry')):''
  const exportable=data&&!stale&&ctx.current.total!=null
  return `<section class="stats-section">${pickers(s,ctx)}
    ${!indices.length?hint(t('请选择近 62 天内有效的起止日期。','Select valid dates within the last 62 days.')):`
    ${hint(rangeLabel(range,indices))}
    ${retry}${noData}${data?totals(ctx):''}
    ${accountSection(s,ctx)}
    ${data?`${heading(t('导出本机用量','Export local usage'))}
      <div class="buttons export-stats">${[['csv','CSV'],['json','JSON'],['week',t('本周周报','This week')],['month',t('本月月报','This month')]].map(([id,title])=>btn('stats-export',id,title,'outline',stale||(!exportable&&['csv','json'].includes(id)))).join('')}</div>
      ${hint(t('CSV 和 JSON 跟随日期与筛选，周报、月报使用对应自然周期。仅导出汇总数值和日期。','CSV and JSON use your dates and filters. Reports cover the current week or month. Only dates and aggregates are exported.'))}
      ${s.statsExport?`<div class="csv-preview"><pre>${esc(s.statsExport.content)}</pre><div class="buttons">${btn('stats-download','',t('保存','Save'),'primary')}${btn('stats-cancel','',t('取消','Cancel'))}</div></div>`:''}`:''}`}</section>`
}

export function statsExport(s,format){
  if(!enabled(s)||s.meter?.failed||!['csv','json','week','month'].includes(format))return null
  const report=['week','month'].includes(format)
  const ctx=statsContext(s,report?format:undefined)
  const {current:c,range,indices}=ctx
  if(!indices.length||c.total==null)return null
  const extension=report?'txt':format
  const content=report?[
    'QuotaPip · '+(format==='week'?t('本周用量','Week to date'):t('本月用量','Month to date')),
    rangeLabel(range,indices),
    t('本机活动 · 当前筛选','Local usage · current filters')+(c.partial?t(' · 部分记录',' · partial'):''),
    t('有记录天数','Days recorded')+' '+c.days+'/'+indices.length,
    'Token '+fmt(c.total)+' · '+t('日均 ','Daily avg ')+fmt(c.average),
    t('输入 ','Input ')+fmt(c.input)+' · '+t('输出 ','Output ')+fmt(c.output),
    t('缓存读取 ','Cache read ')+fmt(c.cached)+' · '+t('缓存写入 ','Cache write ')+fmt(c.cacheWrite),
    t('计量事件 ','Meter events ')+fmt(c.events)
  ].join('\n'):exportUsage(c,format,range)
  return {content,filename:'quotapip-'+format+'-'+dateText(range[indices.at(-1)])+'.'+extension,
    mime:({json:'application/json',csv:'text/csv',txt:'text/plain'})[extension]+';charset=utf-8'}
}
