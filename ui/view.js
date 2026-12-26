import {icon, landscape} from './art.js'
import {budgetPanel,budgetWarnings,expenseSummary} from './budget.js'
import {tokenKinds,midnights} from './tokens.js'
import {statsSection} from './stats.js'
import {statsContext,statsRange,reportedSpend} from './insights.js'
import {allowanceTarget,targetText,paceText,paceDetailText,paceSummaryCandidate,pacePanel,sortMode,sortedAccounts} from './pace.js'
import {providers, quotaRecord, primary, mainReading, tighterWindow, isExpiringSoon, keyOf, stale, stateOf, percentage, visibleReadings} from './model.js'
import {t, esc, time, timeWithZone, countdown, cooldownLeft, nameOf, windowName, metric, displayValue, issue} from './labels.js'
import {enabled,pet,todayText,shortcut,tokenPage,glancePlot} from './meter.js'
import {EXTRA_LOCAL_TOOLS,buildAgentPrompt,batchCandidates} from './intake.js'

const VERSION = '1.1.0'

function btn(action, text, glyph, cls='plain', id='', disabled=false) {
  return `<button class="${cls}" data-do="${action}" data-id="${esc(id)}" ${disabled?'disabled':''} aria-label="${esc(text)}" title="${esc(text)}">${glyph?icon(glyph):''}${cls.includes('icon')?'':esc(text)}</button>`
}

function badge(kind) {
  if(kind==='grant') return `<span class="service" aria-hidden="true">${icon('wallet',20)}</span>`
  const info=providers[kind]
  const extra=EXTRA_LOCAL_TOOLS.find(x=>x.kind===kind)
  const monogram=({codex:'C',grok:'G',opus:'O',agy:'A',minimax:'M','minimax-int':'M',deepseek:'D',kimi:'K','kimi-int':'K',openrouter:'O',siliconflow:'S','siliconflow-int':'S',claude:'C',gemini:'G',opencode:'O',cursor:'C'})[kind]
  const name=info?.name||extra?.name||kind
  return `<span aria-hidden="true" class="service ${kind.split('-')[0]}" title="${esc(name)}">${monogram||'?'}</span>`
}

function localToolName(kind) {
  return providers[kind]?.name || EXTRA_LOCAL_TOOLS.find(x=>x.kind===kind)?.name || kind
}

function extraToolNote(kind, s) {
  if (kind==='claude') return (s.mac||s.windows)
    ? t('已安装 · 可选开启本机用量统计（不查询订阅额度）','Installed · Optional local usage (no subscription quota)')
    : t('已安装 · 本机用量统计仅 macOS 可用','Installed · Local usage is macOS only')
  if (kind==='cursor') return t('已安装 · 仅检测，可开官方用量页（不算已授权）','Installed · Detection only · Official dashboard available (not authorized)')
  return t('已安装 · 仅检测，暂不支持额度查询（不算已授权）','Installed · Detection only · Quota unsupported (not authorized)')
}

function caption(text, extra='') {
  return `<h2>${text}${extra}</h2>`
}

function progress(row,state,decorative=false) {
  if (row.remaining==null) return ''
  const attrs=decorative?'aria-hidden="true"':`role="meter" aria-label="${t('剩余','Remaining')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${row.remaining}"`
  return `<span class="meter ${state}" ${attrs}><i style="width:${row.remaining}%"></i></span>`
}

function privacyBanner(s) {
  if (!s.prefs.private || s.storageError || ['welcome','onboard-sources'].includes(s.page)) return ''
  return `<div class="privacy-bar" role="status">${icon('hidden',15)}<span>${t('已隐藏读数','Readings hidden')}</span><button class="link" data-do="toggle-private">${t('显示','Show')}</button></div>`
}

function header(s) {
  const privToggle = !s.storageError && !['welcome','onboard-sources','recover'].includes(s.page)
    ? `<button class="icon ${s.prefs.private?'active-priv':''}" data-do="toggle-private" aria-pressed="${!!s.prefs.private}" aria-label="${esc(s.prefs.private?t('显示读数','Show readings'):t('隐藏读数','Hide readings'))}" title="${esc(s.prefs.private?t('显示读数','Show readings'):t('隐藏读数','Hide readings'))}">${icon(s.prefs.private?'hidden':'eye',18)}</button>`
    : ''
  if(s.page==='glance')return `<header data-tauri-drag-region><h1 data-tauri-drag-region>${t('余量獭','QuotaPip')}</h1>
    <div class="spacer" data-tauri-drag-region></div>${privToggle}${btn('refresh',t('立即刷新','Refresh now'),'sync','icon '+(s.busy?'spinning':''),'',s.busy)}
    ${btn('manage',t('管理账户','Accounts'),'account','icon')}${btn('hide',t('收起','Hide'),'close','icon')}</header>`
  const top=['home','settings','history','plan','recover'].includes(s.page)
  const label=({home:t('余量獭','QuotaPip'),recover:t('恢复设置','Recover settings'),'onboard-sources':t('选择来源','Choose sources'),grant:t('手填赠额','Manual credit'),settings:t('设置','Settings'),privacy:t('隐私与权限','Privacy & permissions'),history:t('统计','Statistics'),plan:t('规划','Plan'),
    detail:t('账户详情','Account'),add:t('添加来源','Add a source'),connect:t('连接账户','Connect'),
    manage:t('管理账户','Accounts'),remove:t('断开连接','Disconnect'),clear:t('清除历史','Clear history'),
    rename:t('账户别名','Account name'),tokens:t('Token 用量','Token usage'),diagnostics:t('本机诊断','Diagnostics')})[s.page] || 'QuotaPip'
  const sample=s.sample ? btn('demo-exit',t('退出样例','Exit demo'),null,'sample'):''
  return `<header data-tauri-drag-region>
    ${top?'':btn('back',t('返回','Back'),'back','icon')}
    <h1 data-tauri-drag-region>${label}</h1>${sample}
    <div class="spacer" data-tauri-drag-region></div>
    ${s.page==='tokens'?btn('token-retry',t('刷新用量','Refresh usage'),'sync','icon '+(s.meter?.busy?'spinning':''),'',s.meter?.busy):''}
    ${s.page==='home'&&s.mac&&!s.sample&&s.accounts.length?btn('go',t('查看全部额度','All quotas'),'grid','icon','glance'):''}
    ${s.page==='home' && s.accounts.length?privToggle:''}
    ${s.page==='home' && s.accounts.length?btn('refresh',t('立即刷新','Refresh now'),'sync','icon '+(s.busy?'spinning':''),'',s.busy):''}
    ${s.page==='home' && !s.storageError?btn('add',t('添加来源','Add source'),'add','icon','',s.sample):''}
    ${s.page==='detail' || s.page==='plan' || s.page==='history' || s.page==='tokens'?privToggle:''}
    ${s.native?btn('hide',t('收起至托盘','Hide panel'),'close','icon'):''}
  </header>`
}

function navigation(s) {
  return `<nav>${[['home','home',t('概览','Overview')],['history','chart',t('统计','Stats')],['plan','clock',t('规划','Plan')],['settings','settings',t('设置','Settings')]].map(([p,g,title])=>
    `<button data-do="go" data-id="${p}" ${s.page===p||(s.page==='privacy'&&p==='settings')?'aria-current="page"':''}>${icon(g,19)}${title}</button>`).join('')}</nav>`
}

function recoverPage() {
  return `<div class="empty">
    ${icon('warn',32)}
    <b>${t('设置文件无法读取','Settings couldn’t be read')}</b>
    <p class="hint">${t('原始设置已自动保留为本机备份，不会擅自删除。你可以重置后重新开始，或先查看离线样例。','Your original settings were backed up locally and left untouched. Reset to start fresh or explore the offline demo first.')}</p>
    <button class="primary wide" data-do="recover-reset">${t('保留备份并重置','Keep backup & reset')}</button>
    <button class="outline wide" data-do="recover-download">${t('下载损坏设置备份','Download backup file')}</button>
    <button class="outline wide" data-do="demo">${t('先看样例','Explore a demo')}</button>
  </div>`
}

function discoverySummary(s) {
  if (s.prefs.private || !s.detected.length) return ''
  const detected=[...new Set(s.detected)]
  const eligible=batchCandidates({detected,mac:s.mac,windows:s.windows})
  const group=(label,ids)=>ids.length?`<div><b>${label}</b><span>${ids.map(k=>esc(localToolName(k))+(k==='grok'&&s.mac?t('（实验）',' (beta)'):'')).join(' · ')}</span></div>`:''
  return `<div class="discovery-list">
    ${group(t('可查额度','Quota'),eligible.filter(k=>k!=='claude'))}
    ${group(t('本机用量','Local usage'),eligible.filter(k=>k==='claude'))}
    ${group(t('仅识别','Detected only'),detected.filter(k=>!eligible.includes(k)))}
  </div>`
}

function welcome(s) {
  const skipped = !!s.prefs.onboarded
  const found = s.detected.length
  if (skipped) {
    return `<div class="welcome">
      <div class="hero intro compact-hero">${landscape('full',s.prefs.mascot)}
        <div class="hero-text"><b class="eyebrow">${t('尚未连接账户','No accounts yet')}</b>
          <strong>${found?t('发现 '+found+' 个本机工具',found+' local tool'+(found===1?'':'s')+' found'):t('随时可以开始。','Ready when<br>you are.')}</strong></div>
      </div>
      ${caption(t('选择方式','Get started'),btn('demo',t('先看样例','Explore a demo'),null,'link'))}
      <div class="list">
        ${s.detected.map(k=>{
          if (providers[k]?.cli) return `<button class="line" data-do="select" data-id="${k}">${badge(k)}
            <span class="grow"><b>${providers[k].name}</b><small>${t('已安装 · 连接时检查登录状态','Installed · Sign-in checked on connection')}</small></span>
            <span class="action">${t('连接','Connect')}</span>${icon('right',15)}</button>`
          const extra=EXTRA_LOCAL_TOOLS.find(x=>x.kind===k)
          if (!extra) return ''
          return `<div class="line">${badge(k)}
            <span class="grow"><b>${esc(extra.name)}</b><small>${esc(extraToolNote(k,s))}</small></span>
            ${k==='cursor'?btn('portal',t('官网','Official site'),null,'link',k):`<span class="meta">${t('仅检测','Detected')}</span>`}</div>`
        }).join('')}
        <button class="line" data-do="add">${icon('add',22)}<span class="grow"><b>${found?t('更多来源','More sources'):t('添加账户','Add an account')}</b><small>MiniMax · DeepSeek · Kimi · OpenRouter · SiliconFlow</small></span>${icon('right',15)}</button>
      </div>
      <p class="hint centered">${icon('shield',14)}${t('关掉窗口后，仍可从菜单栏或托盘找回。','After closing, reopen from the menu bar or tray.')}</p>
    </div>`
  }
  return `<div class="welcome">
    <div class="hero intro">${landscape('full',s.prefs.mascot)}
      <div class="hero-text"><b class="eyebrow">${s.prefs.mascot?t('你好，我是皮皮','Hello, I’m Pip'):t('欢迎','Welcome')}</b>
        <strong>${t('所有 AI 额度，<br>一眼看清。','Your AI limits,<br>at a glance.')}</strong></div>
    </div>
    ${discoverySummary(s)}
    <button class="primary wide" data-do="onboard-scan">${found?t('查看发现的 '+found+' 个工具','Review '+found+' local tool'+(found===1?'':'s')):t('查找本机工具','Find local tools')}</button>
    <button class="outline wide" data-do="demo">${t('先看样例','Explore a demo')} ${icon('right',15)}</button>
    <button class="link wide centered-link" data-do="add">${t('添加 API 或让我的 AI 帮忙','Add an API or use my agent')}</button>
    <p class="hint centered">${icon('shield',14)}${t('仅检查常见安装位置。经你授权，才会查询额度或统计用量。','Pip checks install locations. Quota and usage checks need your permission.')}</p>
  </div>`
}

function onboardSources(s) {
  const installed=s.detected
  const selected=s.batchSelected||new Set()
  const all=['codex','agy',...(s.mac?['grok']:[])]
  const results=s.batchResults||{}
  const logOn=s.prefs.tokens&&s.prefs.claudeLocalTokens
  const choose=k=>`<input type="checkbox" role="switch" data-batch="${k}" data-do="batch-toggle" data-id="${k}" aria-label="${esc(localToolName(k))}" ${selected.has(k)?'checked':''} ${s.batchBusy?'disabled':''}>`
  const cards=all.filter(k=>installed.includes(k)).map(k=>{
    const a=s.accounts.find(a=>a.kind===k)
    const r=results[k]
    const verified=a&&!a.error&&a.at&&a.rows.length
    const status=verified?t('已验证 · 可查询额度','Verified · Quota available'):a?t('已添加 · 查看状态','Added · Check status'):
      r&&!r.ok?t('连接失败','Connection failed'):t('已安装 · 待授权','Installed · Needs permission')
    if(!a&&s.skippedTools?.has(k))return `<div class="between">${badge(k)}<span class="grow">${localToolName(k)}</span>${btn('onboard-unskip-tool',t('恢复','Show'),null,'link',k)}</div>`
    const tool=k==='codex'?'codex app-server':k==='agy'?'agy usage':'Grok • '+t('实验性','Experimental')
    const note=a?(verified&&!s.prefs.private?esc(displayValue(mainReading(a))):''):
      r&&!r.ok?esc(issue(r.error)):tool
    return `<div class="source-item">
      <div class="between">${badge(k)}<div class="grow"><b>${localToolName(k)}</b><small>${status}</small></div>
        ${a?btn('detail',t('查看详情','Details'),'right','icon',a.id):choose(k)}</div>
      <div class="source-note"><small>${note}</small>${!a?`<div class="buttons">
          ${r&&!r.ok?btn('onboard-retry',t('单独重试','Retry'),null,'link',k,s.batchBusy):btn('select',t('单独连接','Connect one'),null,'link',k,s.batchBusy)}
          ${btn('onboard-skip-tool',t('跳过','Skip'),null,'link',k,s.batchBusy)}
      </div>`:''}</div>
    </div>`
  }).join('')
  const hasClaude=installed.includes('claude')&&(s.mac||s.windows)
  const claude=hasClaude?`<div class="source-item"><div class="between">${badge('claude')}<div class="grow"><b>Claude Code</b>
    <small>${logOn?t('本机用量已开启','Local usage on'):t('仅本机用量 · 可选','Optional local usage')}</small></div>
    ${logOn?icon('check',16):choose('claude')}</div>
    <small>${t('只提取本机日志的计量字段和项目简称，跳过对话正文。无法查询订阅余量。','Reads local counters and project names. Skips chats. No subscription quota.')}</small></div>`:''
  const extras=EXTRA_LOCAL_TOOLS.filter(x=>installed.includes(x.kind)&&!(hasClaude&&x.kind==='claude'))
  const anyQuota=s.accounts.some(a=>a.rows?.length)
  const count=selected.size
  const found=installed.length
  return `${caption(found?t('发现 '+found+' 个本机工具',found+' local tool'+(found===1?'':'s')+' found'):t('未发现本机工具','No local tools found'),btn('detect',t('重新检测','Scan again'),null,'link','',s.batchBusy))}
    <p class="hint">${cards?t('连接后，所选 CLI 会使用当前登录状态联网查询额度。无需填写密钥。','Selected CLIs may contact providers using your current sign-in to check quotas.'):t('可添加 API 账户，或请自己的 AI 帮忙检查接入方式。','Add an API account or ask your agent to find supported tools.')}</p>
    ${cards||claude?`<div class="onboard-card source-list" aria-busy="${!!s.batchBusy}">${cards}${claude}</div>`:''}
    ${count||s.batchBusy?btn('onboard-connect-selected',s.batchBusy?t('正在验证…','Checking…'):t('连接所选工具（'+count+'）','Connect selected ('+count+')'),null,'primary wide','',s.batchBusy):''}
    ${anyQuota||Object.values(results).some(r=>r.ok&&r.kind!=='claude')?btn('go',t('查看额度','View quotas'),null,count?'outline wide':'primary wide','home'):logOn?btn('go',t('查看用量','View usage'),null,'primary wide','history'):''}
    <div class="buttons">${btn('add',t('添加其他来源','More sources'),null,'outline','',s.batchBusy)}${btn('onboard-skip',t('暂不连接','Skip for now'),null,'link','',s.batchBusy)}</div>
    ${extras.length?`${caption(t('其他已安装工具','Also installed'))}<div class="onboard-card source-list">${extras.map(({kind:k,name})=>`<div class="between">${badge(k)}<div class="grow"><b>${name}</b><small>${extraToolNote(k,s)}</small></div>${k==='cursor'?btn('portal',t('官网','Site'),null,'link',k):''}</div>`).join('')}</div>`:''}
    ${!s.accounts.length?btn('demo',t('先看样例','Explore a demo'),null,'link wide'):''}`
}

function expiry(a, now=Math.floor(Date.now()/1000)) {
  if(!a.grant.expires) return t('到期时间未知','Expiry unknown')
  const when=timeWithZone(a.grant.expires,now)
  if(a.grant.expires<=now)return t('已于 '+when+' 到期','Expired '+when)
  const days=Math.ceil((a.grant.expires-now)/86400)
  return t('剩余 '+days+' 天 · ','Within '+days+'d · ')+when
}

function offerExpiry(row, now=Math.floor(Date.now()/1000)){
  if(!row?.reset)return t('到期时间未知','Expiry unknown')
  const d=new Date(row.reset*1000)
  const date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
  return row.reset<=now?t('已于 '+date+' 到期','Expired '+date):t(date+' 到期','Expires '+date)
}

function quotaSummary(s) {
  const {prefs:p,now}=s
  if(p.private)return {title:t('已隐藏读数','Readings hidden')}
  let best
  for(const a of s.accounts){
    if(a.hidden)continue
    const rows=visibleReadings(a)
    for(const row of rows.length?rows:[null]){
      const err=stale(a,p.interval,now,row)
      if(err==='muted')continue
      let rank, detail
      if(err){
        rank=err==='auth'||err==='denied'?1:3
        detail=a.busy?t('正在检查…','Checking…'):issue(err)
      }else if(row.available===false){
        rank=0
        detail=t('当前不可用','Unavailable')
      }else if(row.remaining!=null&&row.remaining<=p.threshold){
        rank=row.remaining===0?0:2
        detail=windowName(row.window)+t('剩余 ',' left ')+displayValue(row)+(row.reset?' · '+countdown(row.reset,now):'')
      }else if(isExpiringSoon(a,now)){
        rank=4
        detail=t('赠额即将到期','Credit expires soon')
      }else continue
      if(!best||rank<best.rank||(rank===2&&best.rank===2&&row.remaining<best.remaining)){
        const pool=a.kind==='agy'&&row?.pool?' · '+row.pool.replace(/ models$/i,''):''
        best={id:a.id,rank,row,remaining:row?.remaining,title:nameOf(a)+pool,detail}
      }
    }
  }
  const warning=paceSummaryCandidate(s)
  if(warning&&(!best||best.rank>warning.rank))return warning
  const budget=budgetWarnings(s)[0]
  if(budget&&(!best||best.rank>3))return {id:'plan',rank:3,title:t('预算提醒','Budget alert'),detail:budget.body}
  return best||{title:s.busy?t('正在查看额度…','Checking quotas…'):t('暂无额度提醒','No quota alerts')}
}

function summaryLink(summary){
  const {id,title,detail}=summary
  return `<button class="quota-summary" data-do="${id==='plan'?'go':'detail'}" data-id="${esc(id)}" title="${esc(title+' · '+detail)}">
    <b>${esc(title)} ${icon('right',14)}</b><small>${esc(detail)}</small></button>`
}

function targetMetric(row){
  const pool=['codex','general'].includes(row.pool)?'':row.pool
  return (pool?pool.replace(/ models$/i,'')+' · ':'')+metric(row)
}

function targetLink(s,a,row){
  const target=allowanceTarget(s,a,row)
  if(!target)return ''
  const quick=s.page==='glance'
  const caption=quick?nameOf(a)+' · '+targetMetric(row):targetMetric(row)+' · '+t('按剩余时间均分','Even pace')
  return `<button class="target-link" data-do="go" data-id="plan">
    ${quick?'':icon('clock',16)}<span><small title="${esc(caption)}">${esc(caption)}</small>
    <b>${esc(targetText(target))}</b></span>${icon('right',15)}
  </button>`
}

function targetPanel(s){
  if(s.prefs.private||s.budgetEdit)return ''
  const pinned=primary(s.accounts,s.prefs.pin)
  const items=[]
  for(const a of [pinned,...s.accounts.filter(a=>a!==pinned)]){
    if(!a||a.hidden)continue
    const first=mainReading(a)
    for(const row of [first,...visibleReadings(a).filter(r=>r!==first)]){
      const target=allowanceTarget(s,a,row)
      if(!target)continue
      const title=nameOf(a)+' · '+targetMetric(row)
      const points=t(`接下来 ${target.hours} 小时可用约 ${target.points} 个百分点`,`About ${target.points} percentage points in the next ${target.hours===1?'hour':'24 hours'}`)
      items.push(`<div class="target-item">
        <div class="target-top"><b>${esc(title)}</b><strong>${esc(displayValue(row))}</strong></div>
        <span>${esc(targetText(target))}</span>
        <small>${esc(points)}</small>
        <small>${esc(countdown(row.reset,s.now))}</small>
      </div>`)
    }
  }
  if(!items.length)return ''
  const title=t('用到下次重置','Pace to reset')
  return `<section class="targets" aria-label="${title}">
    <h2>${title}</h2>
    <div class="list">${items[0]}
      ${items.length>1?`<details class="other-targets"><summary>${t('另有 '+(items.length-1)+' 项额度安排','More targets ('+(items.length-1)+')')}</summary>${items.slice(1).join('')}</details>`:''}
    </div>
    <p class="hint">${t('按各周期剩余时间均分，仅供安排用量。','An even split until each reset. Actual usage may vary.')}</p>
  </section>`
}

function glance(s){
  const p=s.prefs, active=sortedAccounts(s)
  if(!active.length)return dashboard(s)
  const pinned=primary(s.accounts,p.pin)
  const checked=active.filter(a=>a.at&&!a.grant).map(a=>a.at)
  const summary=quotaSummary(s)
  const updated=p.private?t('隐私模式开启','Privacy mode on'):checked.length?t('最近检查 ','Last check ')+time(Math.max(...checked)):t('等待首次读取','Waiting for data')
  const showTip=!p.seenTip && !s.sample && !p.private && active.some(a=>a.at && !a.error)
  const list=active.map(a=>{
    const rows=visibleReadings(a)
    const split=a.kind==='agy'
    const pools=split&&rows.length?[...new Set(rows.map(r=>r.pool))]:[null]
    return pools.map(pool=>{
      const group=pool===null?rows:rows.filter(r=>r.pool===pool)
      const row=pool===null?mainReading(a):group.find(r=>r.window==='weekly')||group[0]
      const error=stale(a,p.interval,s.now,row)
      const selected=pinned===a&&(!pool||mainReading(a)?.pool===pool)
      const alias=nameOf(a,p.private)
      const groupName=pool?.replace(/ models$/i,'').replace(/Claude and GPT/i,'Claude / GPT')
      const title=pool?(p.private||!a.label?t('反重力','Antigravity'):alias)+' · '+groupName:alias
      const main=p.private?'•••':error==='pending'?displayValue(row,false):error?'—':displayValue(row,false)
      const tight=tighterWindow(a,row,p.threshold)
      const hour=group.find(r=>r.window==='5h')
      const cash=rows.find(r=>r.pool==='credits')
      let note=''
      if(p.private)note=t('已隐藏详情','Details hidden')
      else if(error==='limited'){
        const left=cooldownLeft(a.retry,s.now)
        note=t('稍后再试','Try later')+(left?' · '+left:'')+(a.at?' · '+t('上次成功 ','Last ok ')+time(a.at):'')
      }else if(error==='auth'||error==='denied'){
        note=issue(error)
      }else if(error==='pending'){
        note=t('到重置时间了，正在确认','Reset passed · confirming')+(a.at?' · '+time(a.at):'')
      }else if(error){
        note=(a.busy?t('正在检查…','Checking…'):issue(error))+(a.at?' · '+t('上次成功 ','Last ok ')+time(a.at):'')
      }else if(a.grant)note=t('手填 · ','Manual · ')+expiry(a,s.now)
      else if(a.kind==='opus'&&row.pool==='estimated')note=t('累计已用估算 · 余额未知','Estimated spend · balance unknown')
      else if(a.kind==='opus'){
        const cap=row.parts.find(([name])=>name==='cap')?.[1]?.replace('USD ','$')?.replace(/\.00$/,'')
        note=t('单位待核实','Est.')+(cap?' · '+t('上限 ','Cap ')+cap:'')+' · '+offerExpiry(row,s.now)
      }else if(providers[a.kind].wallet)note=row.available===false?t('当前不可用','Unavailable'):t('钱包余额 · 按量付费','Wallet · Pay as you go')
      else if(row.remaining!=null){
        if(tight&&tight!==row){
          const prefix=tight.remaining===0?t('受限 · ','Limited · '):''
          note=prefix+windowName(tight.window)+t(' 剩余 ',' left ')+displayValue(tight)+(tight.reset?' · '+countdown(tight.reset,s.now):'')
        }else if(hour&&hour!==row){
          note=t('5 小时剩余 ','5h left ')+displayValue(hour)+(hour.reset?' · '+countdown(hour.reset,s.now):'')
        }else{
          note=countdown(row.reset,s.now)+(row.reset?' · '+timeWithZone(row.reset,s.now):'')
        }
        if(cash)note+=t(' · 积分 ',' · Credits ')+displayValue(cash)
      }else note=metric(row)
      const unit=p.private||error&&error!=='pending'?'':row.remaining!=null?windowName(row.window)+t('剩余',''):a.kind==='opus'&&row?.pool==='estimated'?t('已用','Spent'):a.kind==='opus'?t('赠额','Offer'):''
      const cls=p.private?'old':error?'old':(row.remaining!=null&&row.remaining<=p.threshold)||(tight&&tight.remaining<=p.threshold)||isExpiringSoon(a,s.now)?'low':'full'
      const focus=pool?a.rows.indexOf(row):-1
      const target=a.id+'~'+focus
      const resetAt=(tight||(hour!==row?hour:null))?.reset
      const forecast=paceText(s,a,row)
      if(forecast)note+=' · '+forecast
      const hint=!p.private&&!error&&resetAt&&row?.remaining!=null?note+' · '+timeWithZone(resetAt,s.now):note
      const value=`<span class="quick-num"><small>${esc(unit)}</small>${esc(main)}</span>`
      const pinAria=p.private?t('固定到皮皮','Pin to Pip'):t('固定 ','Pin ')+title
      return `<div class="quick-row ${cls} ${selected?'chosen':''}">
        <button class="quick-pin" data-do="quick-pin" data-id="${esc(target)}" aria-pressed="${selected}" title="${esc(t('固定到皮皮','Pin to Pip'))}" aria-label="${esc(pinAria)}">
          ${badge(a.kind)}${selected?icon('pin',12):''}
        </button>
        <button class="quick-reading" data-do="detail" data-id="${esc(a.id)}">
          <span class="quick-first"><b${p.private?'':` title="${esc(title)}"`}>${esc(title)}</b>${value}</span>
          <small title="${esc(hint)}">${esc(note)}</small>
          ${!error&&!p.private&&row.remaining!=null?progress(row,cls,true):''}
        </button>
      </div>`
    }).join('')
  }).join('')
  const guide=!summary.id&&!s.busy?targetLink(s,pinned,mainReading(pinned)):''
  const lead=summary.id?summaryLink(summary):guide||`<strong>${summary.title}</strong>`
  const meter=enabled(s)?`<button class="quick-total" data-do="tokens">
    <strong>${todayText(s)} ${icon('right',14)}</strong><small>${updated}</small>${glancePlot(s)}</button>`:
    summary.id?'':`<small>${updated}</small>`
  return `<div class="quick-head"><div class="quick-status">${lead}${meter}</div>${p.mascot?landscape(p.private?'private':summary.rank===0?'empty':summary.rank===4?'expiring':summary.rank===2?'low':summary.id?'old':'full',true):''}${p.private?'':pet(s)}</div>
    ${showTip?`<div class="onboard-tip" role="status"><span>${t('点左侧图标固定到皮皮，点数字看详情','Pin via icon · click reading for details')}</span><button class="icon" data-do="dismiss-tip" aria-label="${t('知道了','Dismiss')}">${icon('close',14)}</button></div>`:''}
    <div class="list quick-list">${list}</div>
    ${showTip?'':`<p class="hint centered">${t('点图标固定到皮皮，点读数看详情','Pin with the icon or click a reading for details')}</p>`}`
}

function spendLine(s,a,r){
  if(s.prefs.private||!s.prefs.history||s.sample||a.hidden||!providers[a.kind].wallet||!r)return ''
  const range=midnights(s.now,31)
  const values=[]
  for(const [period,label] of [['today',t('今日','Today')],['month',t('本月','Month')]]){
    const spend=reportedSpend(a,r,s.history,range,statsRange(range,period))
    if(spend)values.push(label+' '+spend.currency+' '+spend.total)
  }
  return values.length?t('已观察消费 · ','Observed spend · ')+values.join(' · '):''
}

function dashboard(s) {
  const {prefs:p, accounts,now}=s
  if(!accounts.length&&enabled(s)){
    return `<div class="hero intro">${landscape('full',p.mascot)}
      <div class="hero-text"><b class="eyebrow">Claude Code</b><strong>${t('本机用量','Local usage')}</strong></div></div>
      ${shortcut(s)}
      ${btn('go',t('查看统计','View statistics'),'chart','primary wide','history')}
      ${btn('add',t('添加其他来源','Add another source'),'add','outline wide')}`
  }
  if(!accounts.length) return welcome(s)
  const current=primary(accounts,p.pin)
  if (!current) return `<div class="empty">${icon('hidden',28)}<b>${t('账户都隐藏了','All accounts hidden')}</b>${btn('manage',t('管理账户','Manage accounts'),null,'primary')}</div>`
  const row=mainReading(current)
  const error=stale(current,p.interval,now)
  const state=p.private?'old':(!error&&isExpiringSoon(current,now))?'low':stateOf(current,p,now)
  const amount=displayValue(row,p.private)
  const live=!!row && (!error || error==='pending') && !p.private
  const amountOnly=live && row.remaining==null
  const left=live ? metric(row)+(amountOnly?'':t('剩余',' left')) : ''
  const note=p.private ? t('已隐藏读数','Readings hidden')
    : error==='limited' ? t('稍后再试','Try later')+(cooldownLeft(current.retry,now)?' · '+cooldownLeft(current.retry,now):'')
    : error ? (current.busy ? t('正在检查…','Checking…') : issue(error))
    : current.grant ? expiry(current,now) : row.window==='expiry'?offerExpiry(row,now):row.available===false?t('账户当前不可用','Account unavailable')
      : providers[current.kind].wallet?t('按量付费','Pay as you go')+' · '+row.currency
      : amountOnly ? t('按来源计量','As reported')+' · '+row.currency : countdown(row.reset,now)
  const more=sortedAccounts(s).filter(a=>a!==current)
  const forecast=paceText(s,current,row)
  const spend=spendLine(s,current,row)
  const others=more.filter(a=>!providers[a.kind].wallet && !a.grant && !providers[a.kind].offer)
  const offers=more.filter(a=>providers[a.kind].offer)
  const grants=more.filter(a=>a.grant)
  const money=more.filter(a=>providers[a.kind].wallet)
  const mainExtra=current.kind==='agy' && row?row.pool.replace(' Models','').replace('Claude and GPT models','Claude / GPT'):''
  const tight=tighterWindow(current,row,p.threshold)
  const only=visibleReadings(current).filter(x=>x!==row && !stale(current,p.interval,now,x))
  const secondaryRow=tight||only?.[0]
  const name=nameOf(current,p.private)
  const status=live&&state==='empty'?t('已耗尽','Exhausted'):live&&state==='low'&&!isExpiringSoon(current,now)?t('余量偏低','Running low'):''
  const subline=p.private?t('隐私模式','Privacy mode'):current.grant?t('手填 ','Manual ')+time(current.at,true):current.at?t('上次成功 ','Last ok ')+time(current.at):t('未同步','Not synced')
  const manage=s.sample?'':btn('manage',t('管理','Manage'),null,'link')
  const summary=quotaSummary(s)
  return `${summary.id&&(summary.assessment||summary.id!==current.id||summary.row!==row||summary.rank===4)?summaryLink(summary):''}
  <button class="hero ${state} ${s.celebrate&&!p.private?'restored':''}" data-do="detail" data-id="${current.id}">
     ${landscape(p.private?'private':!error&&isExpiringSoon(current,now)?'expiring':state,p.mascot)}
     <span class="hero-text">
       <span class="eyebrow">${icon('pin',14)}<span>${esc(name)}</span></span>
       <span class="measure ${amountOnly?'money':''}${amountOnly&&amount.length>10?' long':''}"><strong>${p.private?'•••':live?esc(amount):'—'}</strong><small>${esc(left)}</small></span>
       ${live && !p.private && error!=='pending' ? progress(row,state,true):''}
       <span class="hero-note">${icon(error?'warn':'clock',14)}${esc(note)}</span>
       <span class="hero-sub">${mainExtra&&!p.private?esc(mainExtra)+' · ':''}${status?status+' · ':''}${esc(subline)}</span>
     </span>
  </button>
  ${targetLink(s,current,row)}
  ${spend?`<button class="subline" data-do="go" data-id="history"><span>${esc(spend)}</span>${icon('right',15)}</button>`:''}
  ${forecast&&!summary.assessment?`<button class="subline" data-do="go" data-id="plan"><span>${esc(forecast)}</span>${icon('right',15)}</button>`:''}
  ${secondaryRow&&!error&&!p.private?`<button class="subline" data-do="detail" data-id="${current.id}">
      <span>${secondaryRow===tight&&tight.remaining===0?t('受限 · ','Limited · '):''}${esc(metric(secondaryRow))} · <b>${esc(displayValue(secondaryRow,false))}</b>${secondaryRow.reset?' · '+countdown(secondaryRow.reset,now):''}</span>
      <span>${only.length>1?t('另有 '+(only.length-1)+' 项','+'+(only.length-1)+' more'):t('全部详情','Details')} ${icon('right',13)}</span>
  </button>`:''}
  ${shortcut(s)}
  ${caption(t('订阅额度','Subscriptions'),manage)}
  ${others.length?`<div class="list">${others.map(a=>accountLine(a,s)).join('')}</div>`:`<div class="quiet">${t('没有其他订阅','No other subscriptions')}</div>`}
  ${offers.length?caption(t('活动赠额','Promotional credit'))+`<div class="list">${offers.map(a=>accountLine(a,s)).join('')}</div>`:''}
  ${money.length?caption(t('按量付费','Pay as you go'),`<span class="meta">${t('使用可能另收费','Extra charges may apply')}</span>`)+`<div class="list">${money.map(a=>accountLine(a,s)).join('')}</div>`:''}
  ${grants.length?caption(t('手填赠额','Manual credits'))+`<div class="list">${grants.map(a=>accountLine(a,s)).join('')}</div>`:''}
  ${!more.length?btn('add',t('添加来源','Add source'),'add','outline wide'):''}
  ${s.sample?`<p class="hint centered">${t('样例数据 · 不会连接真实账户','Demo data · No real accounts connected')}</p>`:''}`
}

function accountLine(a,s) {
  const row=mainReading(a), err=stale(a,s.prefs.interval,s.now)
  const mask=s.prefs.private
  const current=mask?'old':stateOf(a,s.prefs,s.now)
  let detail=mask?t('已隐藏','Hidden'):a.busy?t('正在检查…','Checking…'):err?issue(err)+(a.at?' · '+time(a.at):''):row.remaining!=null?esc(metric(row))+' · '+countdown(row.reset,s.now):esc(metric(row))+' · '+esc(row.currency)
  if (!mask && !err && row.available===false) detail=t('当前不可用','Unavailable')
  if (!mask && !err && a.grant) detail=expiry(a,s.now)
  if (!mask && !err && row.window==='expiry') detail=offerExpiry(row,s.now)
  const forecast=paceText(s,a,row)
  const spend=spendLine(s,a,row)
  const rowLabel=nameOf(a,mask)
  return `<button class="line ${current}" data-do="detail" data-id="${a.id}">${badge(a.kind)}
    <span class="grow"><b${mask?'':` title="${esc(rowLabel)}"`}>${esc(rowLabel)}</b><small>${detail}</small>${!err&&!mask?progress(row,current,true):''}${forecast?`<small>${esc(forecast)}</small>`:''}${spend?`<small>${esc(spend)}</small>`:''}</span>
    <span class="value">${mask?'•••':err&&err!=='pending'?icon('warn',19):esc(displayValue(row,false))}</span>${icon('right',15)}</button>`
}

function add(s) {
  const items=Object.keys(providers).filter(k=>k!=='grok'||s.mac)
  function options(k) {
    const item=providers[k]
    const connected=item.cli && s.accounts.some(a=>a.kind===k)
    const found=s.detected.includes(k)
    const note=connected?t('已连接','Connected'):item.cli?(found?t('已安装 · 连接时检查登录状态','Installed · Sign-in checked on connection'):t('未发现 · 查看说明','Not found · Learn more')):item.host
    return `<button class="line" data-do="select" data-id="${k}" ${connected?'disabled':''}>${badge(k)}
      <span class="grow"><b>${item.name} ${item.region?region(item.region):''}</b><small>${note}</small></span>
      ${icon(connected?'check':'right',17)}</button>`
  }
  const claudeOn=s.prefs.tokens===true&&s.prefs.claudeLocalTokens===true
  const extraDetected=EXTRA_LOCAL_TOOLS.filter(x=>s.detected.includes(x.kind))
  const extraSection=extraDetected.length?`${caption(t('本机检测 · 仅区分能力','Detected · Capability only'))}<div class="list">${extraDetected.map(x=>{
    const k=x.kind
    const action=k==='claude'?(claudeOn?`<span class="meta">${icon('check',14)} ${t('本机用量已开启','Local usage on')}</span>`:(s.mac||s.windows)?btn('claude-usage-optin',t('开启本机用量统计','Enable local usage'),null,'outline',k):`<span class="meta">${t('仅 macOS 可用','macOS only')}</span>`)
      :k==='cursor'?btn('portal',t('官方用量页','Official dashboard'),null,'outline',k)
      :`<span class="meta">${t('仅检测 · 暂不支持','Detection only · Unsupported')}</span>`
    return `<div class="line">${badge(k)}<span class="grow"><b>${esc(x.name)}</b><small>${esc(extraToolNote(k,s))}</small></span>${action}</div>`
  }).join('')}</div>`:''

  const actionLabel=a=>({connect:t('可直接连接','Ready to connect'),'enable-usage':t('可开启本机用量','Local usage can be enabled'),already:t('已连接或已开启','Already connected/on'),unavailable:t('未检测到本机工具','Tool not detected'),unsupported:t('仅检测 · 暂不支持','Detection only · Unsupported'),'needs-form':t('需在内置表单填写密钥','Key needed in built-in form'),portal:t('可打开官方页','Open official page')})[a]||a
  const reasonLabel=r=>({'bad-entry':t('条目格式不正确','Malformed entry'),'unknown-field':t('含不允许的字段（凭据/文本/路径/URL/未知字段会被拒绝）','Disallowed field (credentials/text/path/URL/unknown fields rejected)'),'missing-field':t('缺少必填字段','Missing required field'),'unknown-provider':t('未知服务商','Unknown provider'),'type-mismatch':t('类型与服务商不匹配','Type does not match provider'),'bad-capabilities':t('能力值不合法','Invalid capabilities'),'bad-credential-mode':t('凭据模式不合法','Invalid credential mode'),duplicate:t('同一服务商重复出现','Duplicate provider')})[r]||r
  const preview=!s.prefs.private&&s.intakePreview
  const intakeSelected=s.intakeSelected||new Set()
  const intakeResults=s.intakeResults||{}
  const previewHtml=preview?`<div class="onboard-card">
      <div class="between"><b>${t('导入预览','Import preview')}</b><span class="meta">${s.connecting?t('正在验证…','Checking…'):Object.keys(intakeResults).length?t('已检查所选项','Checked selection'):t('尚未执行','Pending approval')}</span></div>
      <p class="hint">${t('去敏文件只含固定服务商、类型与能力，不含名称、密钥、URL 或路径。API 项不会从文件带入凭据。','Sanitized files hold only fixed providers, types and capabilities — no names, keys, URLs or paths. API keys never come from files.')}</p>
      <div class="list">${(preview.entries||[]).map(e=>{
        const r=intakeResults[e.provider]
        const result=r?r.ok?`<small>${icon('check',14)} ${e.provider==='claude'?t('用量已开启','Local usage on'):t('已连接','Connected')}</small>`:`<small>${esc(issue(r.error))}</small>`:''
        return `<div class="line">${badge(e.provider)}<span class="grow"><b>${esc(localToolName(e.provider))}</b><small>${esc(actionLabel(e.action))}${e.action==='connect'?t(' · 将联网查询额度',' · Online quota check'):e.action==='enable-usage'?t(' · 读取本机日志计量与项目简称',' · Local counters and project names'):''}</small>${result}</span>${e.selectable&&!r?.ok?`<input type="checkbox" role="switch" data-intake="${e.index}" data-do="intake-toggle" data-id="${e.index}" ${intakeSelected.has(e.index)?'checked':''} aria-label="${esc(localToolName(e.provider))}" ${s.connecting?'disabled':''}>`:e.action==='needs-form'?btn('select',t('去填写','Set up'),null,'link',e.provider,s.connecting):e.action==='portal'?btn('portal',t('官网','Site'),null,'link',e.provider,s.connecting):''}</div>`
      }).join('')}</div>
      ${(preview.rejected||[]).length?`<p class="hint">${t('被拒绝的条目（不会导入）：','Rejected entries (not imported):')}</p><div class="list">${preview.rejected.map(r=>`<div class="line"><span class="grow"><small>#${r.index+1} · ${esc(reasonLabel(r.reason))}</small></span></div>`).join('')}</div>`:''}
      <div class="buttons">${btn('intake-apply',t('连接所选并导入','Connect selected & import'),null,'primary','',!intakeSelected.size||s.connecting)}${btn('intake-cancel',t('关闭','Close'),null,'link','',s.connecting)}</div>
    </div>`:''
  const agentSection=`${caption(t('让我的 AI 帮我接入','Let my AI help connect'))}
    <div class="onboard-card">
      <p class="hint">${t('把提示词交给自己的 Agent，请它生成不含密钥的 JSON。检查结果后，再选择要接入的工具。','Ask your agent for a JSON file without credentials. Preview the results, then choose what to connect.')}</p>
      <div class="buttons">
        ${btn('intake-copy-prompt',t('复制提示词','Copy prompt'),null,'primary')}
        ${btn('intake-import',t('导入脱敏 JSON','Import sanitized JSON'),null,'outline','',s.sample||s.prefs.private||s.connecting)}
        ${btn('intake-export',t('导出我的接入配置','Export my config'),null,'outline','',s.sample||s.prefs.private)}
      </div>
      ${s.promptFallback?`<textarea id="prompt-copy" readonly aria-label="${t('手动复制提示词','Copy prompt manually')}">${esc(buildAgentPrompt(zh))}</textarea>`:''}
      <input type="file" data-do="intake-file" accept="application/json,.json" hidden>
      <p class="hint">${s.prefs.private?t('隐私模式下不能导出接入配置。','Export is unavailable in privacy mode.'):t('导出只包含固定服务商、类型与能力，不含标签、密钥或账户标识。','Export contains only fixed providers, types and capabilities — no labels, keys or account IDs.')}</p>
    </div>
    ${previewHtml}`
  return `${agentSection}
    ${btn('onboard-scan',t('批量连接本机工具','Connect local tools together'),null,'outline wide')}
    ${caption(t('本机工具','On this computer'),btn('detect',t('重新检测','Check again'),null,'link'))}<div class="list">${items.filter(k=>providers[k].cli).map(options).join('')}</div>
    ${extraSection}
    ${btn('grant',t('手动记录活动赠额','Record a promotional credit'),'wallet','outline wide')}
    ${caption(t('订阅密钥','Plan key'))}<div class="list">${items.filter(k=>k.startsWith('minimax')).map(options).join('')}</div>
    ${caption(t('按量付费 · API 密钥','Pay as you go · API key'))}<div class="list">${items.filter(k=>providers[k].wallet).map(options).join('')}</div>
    <p class="hint">${t('请按开户站点选择地区，密钥不会跨站点重试。','Choose your account region. Keys never cross regions.')}</p>
    ${caption(t('官方用量页','Official dashboards'))}
    <div class="list">${[['claude','Claude','claude.ai'],['grok','Grok / SuperGrok','grok.com'],['kimi-code','Kimi Code','kimi.com'],['glm',t('智谱 GLM','GLM Coding'),'bigmodel.cn'],['cursor','Cursor','cursor.com']].map(([k,name,host])=>`<button class="line setting" data-do="portal" data-id="${k}"><span class="grow">${name}</span><small>${host}</small>${icon('external',15)}</button>`).join('')}</div>
    <p class="hint">${t('仅用浏览器打开官网，不读取登录信息或同步额度。','Opens in your browser. No sign-in data or limits are read.')}</p>`
}

function region(r) {
  return r==='CN'?t('中国站','China'):t('国际站','Global')
}
function aliasInput(value='') {
  return `<label class="field">${t('别名（可选）','Label (optional)')}<input name="label" autocomplete="off" maxlength="60" placeholder="${t('如 工作室、个人','e.g. Studio, Personal')}" value="${esc(value)}"></label>`
}
function connection(s){
  const k=s.selected, info=providers[k]
  if(!info) return `<div class="profile">${badge(k)}<strong>${esc(localToolName(k))}</strong></div>
    <p class="hint">${esc(extraToolNote(k,s)||t('此工具仅支持检测，暂不支持连接额度。','This tool is detection only and cannot connect for quota.'))}</p>
    <div class="buttons">${btn('add',t('返回添加来源','Back to sources'),null,'outline')}${btn('detect',t('重新检测','Check again'),'sync','outline')}</div>`
  const missing=info.cli && !s.detected.includes(k)
  const cmd=k==='codex'?'codex app-server':k==='grok'?'grok dashboard → /usage show':'agy usage --json'
  const vaultName=s.mac?t('macOS 钥匙串','macOS Keychain'):t('系统凭据管理器','OS Credential Store')
  const note=info.cli?t(`通过本机 ${cmd} 读取当前登录账户的额度。Token 统计另由设置控制，只提取本机计量字段。`,`Checks the current account via ${cmd}. The separate token setting reads local counters only.`):
    t(`服务：${info.name}${info.region?' '+region(info.region):''} · 固定目标域名：${info.host}。验证成功后密钥仅保存在 ${vaultName}，不会写入界面或日志。此密钥可能同时拥有消费权限，建议使用低权限专用密钥。`,`Service: ${info.name}${info.region?' '+region(info.region):''} · Fixed host: ${info.host}. After verification the key is saved only in ${vaultName}, never in UI storage or logs. It may allow paid use.`)
  return `<div class="profile">${badge(k)}<strong>${info.name} ${info.region?region(info.region):''}</strong></div>
    <form id="connection" autocomplete="off">
    <div class="info">${icon('shield',19)}<p>${note}</p></div>
    ${k==='grok'?`<p class="hint">${t('实验性读取英文仪表盘。周窗口按已用比例换算，CLI 布局变化可能导致读取失败。','Experimental English dashboard reader. Weekly usage is converted to remaining. Layout changes may interrupt checks.')}</p>`:''}
    ${missing?`<p class="hint">${t('请先安装并登录官方命令行工具，再重新检测。目前仅检测可执行文件。','Install and sign in to the official CLI, then check again. Detection only looks for an executable.')}</p>${btn('detect',t('重新检测','Check again'),'sync','outline wide')}`:`
    ${aliasInput()}
    ${info.cli?'':`<label class="field">${info.wallet?t('API 密钥','API key'):t('M Plan 订阅密钥','M Plan subscription key')}<input name="secret" type="password" autocomplete="new-password" spellcheck="false" maxlength="2048" required></label>`}
    <p class="hint">${s.prefs.interval?t('连接后每 '+s.prefs.interval+' 分钟检查一次，可随时断开。不会自动跨站点重试。','Checks every '+s.prefs.interval+' minutes. Disconnect anytime. Never retries across regions.'):t('仅手动刷新。','Manual refresh only.')}</p>
    <button class="primary wide" type="submit" ${s.connecting?'disabled':''}>${s.connecting?t('正在验证…','Checking…'):info.cli?t('允许读取额度','Allow quota checks'):t('验证并保存','Verify & save')}</button>`}
    <p class="form-error" role="alert"></p></form>`
}

function grantForm(a) {
  const date=a?.grant.expires?new Date(a.grant.expires*1000):null
  const local=date?new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,16):''
  return `<form id="grant" autocomplete="off">
    <p class="hint">${t('只存在本机，不自动扣减。请按活动页面手动更新。','Saved locally. No automatic deductions. Update it from the offer page.')}</p>
    <label class="field">${t('活动名称','Offer name')}<input name="label" required maxlength="36" value="${esc(a?.label)}" placeholder="${t('例如 试用赠金','e.g. Trial credits')}"></label>
    <label class="field">${t('剩余金额或积分','Remaining amount')}<input name="amount" type="text" inputmode="decimal" maxlength="16" placeholder="0.00" value="${esc(a?.grant.amount)}" required></label>
    <label class="line setting list"><span class="grow">${t('单位','Unit')}</span><select name="currency">${['USD','CNY','credits'].map(c=>`<option value="${c}" ${a?.grant.currency===c?'selected':''}>${c==='credits'?t('积分','Credits'):c}</option>`).join('')}</select></label>
    <label class="field">${t('当地到期时间（可选）','Local expiry (optional)')}<input name="expires" type="datetime-local" value="${local}"></label>
    <details class="rationale" ${a?.grant && ['source','initial','limits','cash','received'].some(k=>a.grant[k]!=null)?'open':''}>
      <summary>${t('来源与使用限制（可选）','Source & terms (optional)')}</summary>
      <label class="field">${t('服务商','Provider')}<input name="source" maxlength="36" value="${esc(a?.grant.source)}"></label>
      <label class="field">${t('初始额度','Original credit')}<input name="initial" type="text" inputmode="decimal" maxlength="16" value="${esc(a?.grant.initial)}"></label>
      <label class="field">${t('获得日期','Received on')}<input name="received" type="date" value="${esc(a?.grant.received)}"></label>
      <label class="field">${t('使用限制','Restrictions')}<input name="limits" maxlength="120" value="${esc(a?.grant.limits)}" placeholder="${t('例如 仅限指定模型','e.g. Selected models only')}"></label>
      <label class="line setting"><span class="grow">${t('用完后使用现金','Use cash after credit')}</span><select name="cash">
        <option value="">${t('未设置','Unset')}</option>
        <option value="no" ${a?.grant.cash===false?'selected':''}>${t('不允许','No')}</option>
        <option value="yes" ${a?.grant.cash===true?'selected':''}>${t('允许','Yes')}</option>
      </select></label>
      <p class="hint">${t('仅记录个人偏好。请在服务商处管理扣款权限。','Preference only. Manage billing permissions with the provider.')}</p>
    </details>
    <button class="primary wide" type="submit">${t('保存到本机','Save locally')}</button>
    <p role="alert" class="form-error"></p>
  </form>`
}

function nextCheck(s,a){
  if(a.sample||a.grant)return ''
  if(a.hidden)return t('已隐藏，暂停刷新','Hidden · Updates paused')
  if(a.busy)return t('正在检查…','Checking…')
  if(a.blocked)return t('自动刷新已暂停，请手动重试','Paused · Retry manually')
  if(!s.prefs.interval)return t('仅手动刷新','Manual refresh only')
  if(a.retry)return a.error==='limited'?t('按服务商限流冷却 ','Rate-limit cooldown ')+cooldownLeft(a.retry,s.now):t('等待退避重试','Waiting to retry')
  if(!a.at)return t('等待首次检查','First check pending')
  const resets=a.rows.filter(r=>r.reset>a.at).map(r=>r.reset)
  const next=Math.ceil(Math.min(a.at+s.prefs.interval*60,...resets)/60)*60
  return next<=s.now?t('等待检查','Check pending'):t('预计下次检查 ','Next check around ')+time(next)
}

function detail(s,a){
  if(!a) return dashboard(s)
  const p=s.prefs, err=stale(a,p.interval,s.now)
  const pinned=primary(s.accounts,p.pin)?.id===a.id
  const pools=new Set(a.rows.filter(r=>r.remaining!=null).map(r=>r.pool))
  const visible=visibleReadings(a).filter(r=>r.remaining!=null)
  const items=a.rows.map((r,i)=>{
    const rowError=stale(a,p.interval,s.now,r)
    const forecast=paceDetailText(s,a,r)
    const target=allowanceTarget(s,a,r)
    const info=quotaRecord(a,r,p,s.now)
    const muted=a.muted?.includes(r.pool)
    const first=a.rows.findIndex(x=>x.pool===r.pool)===i
    if(muted) return first?`<div class="reading"><div class="between"><b>${esc(r.pool)} · ${t('已隐藏','Hidden')}</b>${btn('mute',t('显示','Show'),null,'link',String(i))}</div></div>`:''
    const name=['codex','general'].includes(r.pool)?'':r.pool
    const label=(name&&r.remaining!=null?esc(name)+' · ':'')+esc(metric(r))
    const free=r.remaining!=null
    const when=r.reset?timeWithZone(r.reset,s.now)+' · '+countdown(r.reset,s.now):t('未提供重置时间','No reset time provided')
    const selected=keyOf(r)===a.focus
    const poolAlertMuted=Array.isArray(p.mutedPools?.[a.id])&&p.mutedPools[a.id].includes(r.pool)
    return `<div class="reading ${rowError?'dim':''}">
      <div class="between"><b>${label}</b><strong>${esc(displayValue(r,p.private))}</strong></div>
      ${free&&!p.private?progress(r,rowError?'old':r.remaining<=p.threshold?'low':'full'):''}
      ${!p.private&&info.status==='exhausted'?`<small class="danger">${t('已耗尽','Exhausted')}</small>`:''}
      ${forecast?`<small>${esc(forecast)}</small>`:''}
      ${target?`<small>${t('均分参考','Even pace')} · ${esc(targetText(target))}</small>`:''}
      ${rowError==='pending'?`<small>${issue('pending')} · ${t('上次读数','Last reading')}</small>`:''}
      <div class="between"><small>${p.private?t('已隐藏','Hidden'):free?when:r.currency==='credits'?t('独立于订阅额度','Separate credits'):esc(r.currency)}</small>
      ${free&&!a.sample&&visible.length>1?btn('focus',selected?t('自动选择','Auto'):t('优先显示','Prefer'),null,'link',String(i)):''}</div>
      ${free&&!a.sample&&first?`<div class="between">
        ${pools.size>1&&visible.some(x=>x.pool!==r.pool)?btn('mute',t('隐藏此模型组','Hide this group'),null,'link',String(i)):''}
        ${btn('mute-pool-alert',poolAlertMuted?t('取消静音提醒','Unmute alert'):t('静音此池提醒','Mute alert'),null,'link',a.id+'~'+r.pool)}
      </div>`:''}
      ${r.available===false?`<small>${t('账户当前不可用','Account is unavailable')}</small>`:''}
      ${(r.parts||[]).map(([k,v])=>`<div class="between part">${esc(metric({pool:k}))}<span>${p.private?'•••':esc(v)}</span></div>`).join('')}
    </div>`
  }).join('')
  const sourceRationale = a.grant?t('你手动填写的记录，不会改变服务商扣费方式。','Manual record. Your provider’s billing stays unchanged.'):a.kind==='opus'&&a.rows[0]?.pool==='estimated'?t('按美分估算该密钥累计用量，可能包含其他模型。平台未返回可用余额。','Estimated key spend in cents across models. Balance unavailable.'):
    a.kind==='opus'?t('个人活动赠额，按美分估算。来源未注明单位，实际金额以活动页为准。','Personal offer. Estimated in cents because the source omits the unit. Confirm with the provider.'):
    a.kind==='grok'?t('Grok CLI · 英文仪表盘，按周已用比例换算。格式变化时会停止重试。','Grok CLI · Converted from weekly dashboard usage. Stops retrying on layout changes.'):
    a.kind==='deepseek'?t('DeepSeek 钱包余额独立于订阅，充值与赠金为分项，不重复相加。','DeepSeek wallet is separate from subscriptions; cash and grants are sub-items, not added twice.'):
    a.kind==='agy'?t('按官方工具返回的共享模型组分别展示，同组多个模型共用同一额度池。','Shared model groups from official CLI; models in a group share one pool.'):
    providers[a.kind].cli?t('官方 CLI · 仅跟随当前登录，不会伪造多个账户。','Official CLI · Follows current login only.'):
    esc(providers[a.kind].host)
  const lastOk=a.grant?t('上次手填 ','Last entry '):t('上次成功 ','Last success ')
  const expiryNote=!p.private&&(a.grant?expiry(a,s.now):a.kind==='opus'&&a.rows[0]?.window==='expiry'?offerExpiry(a.rows[0],s.now):'')
  const info=quotaRecord(a,mainReading(a),p,s.now)
  const sourceLabel=({manual:t('手动记录','Manual entry'),estimate:t('估算 · 待核实','Estimate · Verify with provider'),'api-spend':t('API 累计消费','Reported spend'),wallet:t('官方余额','Provider balance'),cli:a.kind==='grok'?t('仪表盘换算','Derived from dashboard'):t('官方 CLI 额度','Official CLI quota'),'api-quota':t('官方 API 额度','Provider quota')})[info.source]
  return `<div class="profile">${badge(a.kind)}<strong>${esc(nameOf(a,p.private))}</strong></div>
    <p class="hint">${sourceLabel}</p>
    ${err&&err!=='pending'?`<div class="info alert" role="alert">${icon('warn',18)}<p>${issue(err)}${a.at&&err!=='muted'?' · '+t('下方为上次读数','Previous values below'):''}${p.private?'':a.error==='limited'&&a.retry>s.now?' · '+cooldownLeft(a.retry,s.now):a.retry>s.now?' · '+time(a.retry)+t(' 后重试',' retry'):''}</p></div>`:''}
    ${items?`<div class="list">${items}</div>`:''}
    <div class="buttons">${btn('pin',pinned?t('已固定','Pinned'):t('固定到顶部','Pin to top'),'pin','outline',a.id,pinned||a.hidden)}
    ${a.grant?btn('grant',t('修改赠额','Edit credit'),null,'outline',a.id,p.private):btn('retry',a.busy?t('正在检查','Checking'):(err==='auth'?t('我已登录，重试','Signed in · Retry'):t('刷新','Refresh')),'sync','outline',a.id,!!a.busy||a.hidden||(a.error==='limited'&&a.retry>s.now))}</div>
    <p class="hint">${lastOk}${a.at&&!p.private?timeWithZone(a.at,s.now):p.private?'•••':'—'}${a.sample?' · '+t('样例','Demo'):''}${expiryNote?' · '+esc(expiryNote):''}${!a.sample&&!a.grant&&!p.private?'<br>'+esc(nextCheck(s,a)):''}</p>
    ${a.grant&&!p.private?[
      [t('服务商','Provider'),a.grant.source],
      [t('初始额度','Original credit'),a.grant.initial&&a.grant.initial+' '+a.grant.currency],
      [t('获得日期','Received on'),a.grant.received],
      [t('使用限制','Restrictions'),a.grant.limits],
      [t('用完后使用现金（仅偏好）','Use cash (preference only)'),a.grant.cash==null?'':a.grant.cash?t('允许','Yes'):t('不允许','No')]
    ].filter(([,v])=>v).map(([k,v])=>`<p class="hint">${k} · ${esc(v)}</p>`).join(''):''}
    ${shortcut(s,a.kind)}
    <details class="rationale"><summary>${t('数据来源与说明','Source & details')}</summary>
      <p class="hint">${sourceRationale}${expiryNote?'<br>'+esc(expiryNote):''}</p>
    </details>
    ${!a.sample?`<p class="hint">${t('固定仅改变显示，不会切换原工具的账户。','Pinning only changes this display, never your login.')}</p>
      ${p.private?`<p class="hint">${t('关闭隐私遮挡后可编辑或断开账户。','Turn off privacy mode before editing or disconnecting an account.')}</p>`:''}
      <div class="buttons">${btn('rename',t('修改别名','Rename'),null,'link',a.id,p.private)}${btn('remove',t('断开并清除','Disconnect'),'trash','link danger',a.id,p.private)}</div>`:''}`
}

function manage(s){
  return `<div class="list">${choice('sort',t('账户排序','Order'),sortMode(s),[
    ['urgent',t('紧急优先','Urgency')],['remaining',t('剩余最少','Lowest first')],['recent',t('最近查看','Recently viewed')],
    ['provider',t('按服务商','Provider')],['account',t('按账户名称','Account name')],['manual',t('手动','Manual')]])}</div>
  <p class="hint">${t('调整显示顺序。隐藏只暂停刷新与提醒，不删除凭据或历史；随时可恢复。','Reorder accounts. Hiding pauses updates and alerts without deleting keys or history.')}</p>
  <div class="list">${s.accounts.map((a,i)=>`<div class="line">
    <button class="grow" data-do="detail" data-id="${a.id}"><b>${esc(nameOf(a,s.prefs.private))}</b>
    <small>${a.hidden?t('已隐藏','Hidden'):primary(s.accounts,s.prefs.pin)===a?t('已固定','Pinned'):t('显示中','Visible')}</small></button>
    ${btn('up',t('上移','Move up'),'up','icon',a.id,i===0)}
    ${btn('down',t('下移','Move down'),'down','icon',a.id,i===s.accounts.length-1)}
    ${btn('toggle',a.hidden?t('显示','Show'):t('隐藏','Hide'),a.hidden?'hidden':'eye','icon',a.id)}
  </div>`).join('')}</div>
  ${btn('add',t('添加来源','Add source'),'add','outline wide','',s.sample)}`
}

function choice(key,title,current,options,disabled=false){
  return `<label class="line setting"><span class="grow">${title}</span><select data-pref="${key}" ${disabled?'disabled':''}>${options.map(([value,label])=>`<option value="${value}" ${value===current?'selected':''}>${label}</option>`).join('')}</select></label>`
}
function toggle(key,title,checked,disabled=false){
  return `<label class="line setting"><span class="grow">${title}</span><input type="checkbox" role="switch" data-pref="${key}" ${checked?'checked':''} ${disabled?'disabled':''}></label>`
}
function privacy(s){
  const p=s.prefs
  const tracked=enabled(s)
  const list=s.accounts.map(a=>{
    const info=providers[a.kind]
    const access=a.grant?t('手动填写，仅保存在本机','Local manual record'):a.hidden?t('已隐藏，暂停自动刷新','Hidden · refresh paused'):
      info.cli?t('使用当前 CLI 登录，可能联网查询','Uses the current CLI login. May go online.'):
      t('访问服务商查询，密钥由系统保管','Contacts provider. System key storage.')+(info.host?' · '+info.host:'')
    return `<div class="line">${badge(a.kind)}<div class="grow"><b>${esc(nameOf(a,p.private))}</b><small>${esc(access)}</small></div>
      ${btn('remove',a.grant?t('移除','Remove'):t('断开','Disconnect'),null,'link',a.id,p.private||s.sample)}</div>`
  }).join('')
  const points=Object.values(s.history||{}).reduce((n,rows)=>n+rows.length,0)
  return `<div class="list">${toggle('private',t('隐私模式','Privacy mode'),p.private)}</div>
    <p class="hint">${t('开启后隐藏读数，暂停通知、日志统计和趋势记录。账户额度仍按刷新设置查询。','Hides readings and pauses alerts, local metering and history. Scheduled quota checks continue.')}</p>
    ${caption(t('已接入来源','Connected sources'))}
    ${list?`<div class="list permissions">${list}</div>`:btn('add',t('添加来源','Add source'),null,'outline wide','',s.sample)}
    ${caption(t('本机数据','On this device'))}
    <div class="list">
      ${(s.mac||s.windows)?toggle('tokens',t('本机 Token 统计','Local token usage'),!!p.tokens,s.sample):''}
      ${(s.mac||s.windows)?toggle('claudeLocalTokens',t('含 Claude Code 通用日志','Include Claude Code logs'),!!p.claudeLocalTokens,s.sample||!p.tokens):''}
      ${toggle('history',t('保存本地趋势','Save local trends'),p.history,s.sample)}
    </div>
    <p class="hint">${tracked?esc(t('当前统计范围','Current scope')+' · '+tokenKinds(s.accounts,p,s.windows).map(localToolName).join(' / ')):t('本机统计已暂停','Local usage paused')}</p>
    <p class="hint">${t('仅提取计量、时间、模型系列及项目简称，跳过聊天正文。额度记录和预算留在这台设备上。','Extracts counters, times, model families and project names. Skips chat text. History and budgets stay on this device.')}</p>
    <p class="hint">${t('CLI 预测样本退出即清。API 趋势最多保存 30 天。删除趋势不会删除原始 CLI 日志。','CLI forecasts reset on quit. API history lasts up to 30 days. Clearing trends leaves original logs untouched.')}</p>
    ${!s.sample&&!p.private?`<small>${t('API 历史读数','Saved API readings')} · ${points}</small>
    ${btn('clear',t('清除历史和预测样本','Clear trends and forecast samples'),null,'link wide danger')}`:''}`
}

function settings(s){
  const p=s.prefs, sys=['system',t('跟随系统','System')]
  return `<div class="list">
    <button class="line setting" data-do="privacy">${icon('shield',17)}<span class="grow">${t('隐私与权限','Privacy & permissions')}</span>${icon('right',15)}</button>
    <button class="line setting" data-do="manage"><span class="grow">${t('账户与顺序','Accounts & order')}</span>${s.accounts.length} ${icon('right',16)}</button>
    ${choice('interval',t('刷新间隔','Refresh interval'),p.interval,[0,5,15,30,60].map(n=>[n,n?n+t(' 分钟',' min'):t('手动','Manual')]))}
    ${toggle('private',t('隐藏别名和数字','Hide labels & values'),p.private)}
    </div>
    ${caption(t('外观','Appearance'))}<div class="list">
    ${choice('lang','语言 · Language',p.lang,[sys,['zh','简体中文'],['en','English']])}
    ${choice('theme',t('主题','Theme'),p.theme,[sys,['light',t('浅色','Light')],['dark',t('深色','Dark')]])}
    ${toggle('mascot',t('显示小水獭','Show Pip'),p.mascot)}
    ${toggle('animation',t('界面动画','Interface motion'),p.animation)}
    ${s.mac?choice('trayMode',t('菜单栏显示','Menu bar label'),p.trayMode||'main',[['main',t('主账户','Pinned account')],['tightest',t('最紧两项','Two tightest')],['icon',t('仅图标','Icon only')]],s.sample):''}
    ${s.mac?toggle('orb',t('桌面悬浮球','Floating Pip'),p.orb,s.sample):''}
    ${s.mac?choice('orbSize',t('浮球大小','Pip size'),p.orbSize||'standard',[['small',t('小巧','Small')],['standard',t('标准','Standard')],['large',t('醒目','Large')]],s.sample||!p.orb):''}
    ${s.mac?toggle('orbSnap',t('边缘吸附','Snap to edges'),p.orbSnap!==false,s.sample||!p.orb):''}
    ${s.mac?toggle('orbDim',t('闲置淡化 (70%)','Idle dim (70%)'),!!p.orbDim,s.sample||!p.orb):''}
    ${s.mac?toggle('orbFullscreenHide',t('全屏时退避','Hide in fullscreen'),p.orbFullscreenHide!==false,s.sample||!p.orb):''}
    ${s.mac?toggle('orbScroll',t('滚轮切换账户','Scroll to switch'),p.orbScroll!==false,s.sample||!p.orb):''}
    ${s.mac?`<button class="line setting" data-do="orb-reset" ${s.sample||!p.orb?'disabled':''}><span class="grow">${t('恢复浮球默认位置','Reset Pip position')}</span>${icon('pin',15)}</button>`:''}
    ${(s.mac||s.windows)?toggle('tokens',t('本机 Token 统计','Local token usage'),!!p.tokens,s.sample):''}
    ${(s.mac||s.windows)&&p.claudeLocalTokens&&p.tokens?toggle('claudeLogsOnly',t('仅读取 Claude Code','Only read Claude Code'),!!p.claudeLogsOnly,s.sample):''}
    ${(s.mac||s.windows)?toggle('claudeLocalTokens',t('含 Claude Code 通用日志','Include Claude Code logs'),!!p.claudeLocalTokens,s.sample||!p.tokens):''}
    </div>
    ${s.mac?`<p class="hint">${t('拖动皮皮挪位置，滚动切换账户。点水獭看额度，右键可以摸摸它。','Drag to move Pip. Scroll to switch accounts. Click for quotas or right-click to pet Pip.')}</p>
    ` :''}
    ${(s.mac||s.windows)?`<p class="hint">${t('本机统计会读取已接入来源的计量、模型和项目简称，跳过对话正文。Opus 和 DeepSeek 的路由记录可能来自 Codex 与 Claude Code。','Local metering reads counters, model families and project names, skipping messages. Routed Opus and DeepSeek records can come from Codex and Claude Code.')}</p>`:''}
    ${caption(t('提醒与记录','Alerts & history'))}<div class="list">
    ${toggle('alerts',t('低额度通知','Low balance alerts'),p.alerts,s.sample)}
    ${choice('threshold',t('剩余阈值','Low threshold'),p.threshold,[5,10,20,30].map(n=>[n,n+'%']))}
    ${toggle('exhaustion',t('额度已耗尽','Exhausted'),p.exhaustion,s.sample)}
    ${toggle('recovery',t('额度恢复提醒','Reset alerts'),p.recovery,s.sample)}
    ${choice('expiryAlertHours',t('赠额到期提醒','Credit expiry alert'),p.expiryAlertHours||0,[[0,t('关闭','Off')],[24,t('提前 24 小时','24h before')],[72,t('提前 3 天','3 days before')]],s.sample)}
    ${toggle('forecastAlert',t('预计提前耗尽','Forecast shortfall'),p.forecastAlert,s.sample||!p.history)}
    ${toggle('budgetAlert',t('达到预算提醒线','Budget threshold'),p.budgetAlert,s.sample)}
    ${toggle('spikeAlert',t('本机用量异常升高','Unusual local usage'),p.spikeAlert,s.sample||!p.tokens)}
    ${choice('spikeMultiple',t('超过近期日均','Above recent average'),p.spikeMultiple,[2,3,5].map(v=>[v,v+'×']),!p.spikeAlert||s.sample)}
    ${toggle('authAlert',t('登录或凭据失效','Sign-in expired'),p.authAlert,s.sample)}
    ${choice('cooldown',t('同类提醒最短间隔','Cooldown'),p.cooldown,[15,30,60,180,360].map(v=>[v,v+t(' 分钟',' min')]),s.sample)}
    ${choice('quietStart',t('静默开始','Quiet start'),p.quietStart||'',[['',t('关闭','Off')],...Array.from({length:24},(_,h)=>[String(h).padStart(2,'0')+':00',String(h).padStart(2,'0')+':00'])],s.sample)}
    ${choice('quietEnd',t('静默结束','Quiet end'),p.quietEnd||'',[['',t('关闭','Off')],...Array.from({length:24},(_,h)=>[String(h).padStart(2,'0')+':00',String(h).padStart(2,'0')+':00'])],s.sample)}
    ${toggle('history',t('保存本地趋势','Save local trends'),p.history,s.sample)}
    <button class="line setting" data-do="test-notify" ${s.sample||!s.native||p.private?'disabled':''} title="${esc(p.private?t('隐私模式下已暂停通知','Alerts paused in privacy mode'):t('发送样例通知','Send sample alert'))}"><span class="grow">${t('发送样例通知','Send sample alert')}</span>${icon('bell',15)}</button>
    </div>
    ${(p.quietStart&&!p.quietEnd)||(!p.quietStart&&p.quietEnd)?`<p class="hint">${t('请同时选择开始和结束时间，静默时段才会生效。','Select both start and end times to activate quiet hours.')}</p>`:p.quietStart&&p.quietEnd&&p.quietStart===p.quietEnd?`<p class="hint">${t('静默开始与结束时间相同，当前未生效。','Start and end match; quiet hours are inactive.')}</p>`:p.quietStart&&p.quietEnd?`<p class="hint">${t(`静默时段已生效：${p.quietStart} – ${p.quietEnd}`,`Quiet hours active: ${p.quietStart} – ${p.quietEnd}`)}</p>`:''}
    <p class="hint">${t('提醒默认关闭。CLI 仅在重置时间明确且不变时提醒低额；恢复提醒仅限身份稳定的密钥账户。','Alerts are off by default. CLI low alerts need a fixed reset time; reset alerts apply only to stable key accounts.')}</p>
    ${caption(t('系统','System'))}<div class="list">
    ${toggle('login',t('开机启动','Launch at login'),s.login,!s.native||s.sample||s.login==null)}
    ${s.mac?toggle('globalHotkeys',t('全局快捷键','Global shortcuts'),!!p.globalHotkeys,s.sample):''}
    <button class="line setting" data-do="export-config" ${s.sample||p.private?'disabled':''} title="${esc(p.private?t('隐私模式下已禁用导出','Export disabled in privacy mode'):t('导出外观设置 (JSON)','Export appearance (JSON)'))}"><span class="grow">${t('导出外观设置 (JSON)','Export appearance (JSON)')}</span>${icon('right',15)}</button>
    <button class="line setting" data-do="import-config" ${s.sample||p.private?'disabled':''}><span class="grow">${t('导入外观设置 (JSON)','Import appearance (JSON)')}</span>${icon('right',15)}</button>
    <input type="file" accept="application/json,.json" data-do="import-config-file" aria-label="${esc(t('导入设置文件','Import settings file'))}" hidden>
    ${s.importPrefs&&!p.private?`<div class="onboard-card"><b>${t('外观设置预览','Preview appearance')}</b>
      <small>${esc([s.importPrefs.theme,s.importPrefs.lang,s.importPrefs.orbSize,s.importPrefs.trayMode].join(' · '))}</small>
      <p class="hint">${t('仅更新外观、语言、排序与浮球样式。原账户、权限、预算和统计记录保留。','Updates appearance, language, sorting and Pip style only. Keeps accounts, permissions, budgets and history.')}</p>
      <div class="buttons">${btn('apply-config',t('确认导入','Apply'),null,'primary')}${btn('intake-cancel',t('取消','Cancel'),null,'outline')}</div></div>`:''}
    <button class="line setting" data-do="diagnostics"><span class="grow">${t('本机诊断摘要','Diagnostics')}</span>${icon('right',15)}</button>
    <button class="line setting" data-do="${s.sample?'demo-exit':'demo'}"><span class="grow">${s.sample?t('退出样例','Exit demo'):t('查看样例','Explore demo')}</span>${icon('right',15)}</button>
    ${s.native?`<button class="line setting" data-do="quit"><span class="grow">${t('退出余量獭','Quit QuotaPip')}</span>${icon('power',16)}</button>`:''}
    </div><p class="hint centered">${t('导出的 JSON 仅含账户结构与偏好，不含 API 密钥。','Exported JSON contains layout and preferences only — no API keys.')}</p>${s.mac?`<p class="hint centered">${t('全局快捷键：⌥⌘Q 显隐面板 · ⇧⌥⌘P 一键隐私 · 面板内 ⌘P / ⌘R / ⌘,','Global: ⌥⌘Q panel · ⇧⌥⌘P privacy · In-app ⌘P / ⌘R / ⌘,')}</p>`:`<p class="hint centered">${t('面板内快捷键：Ctrl+P / Ctrl+R / Ctrl+,','In-app shortcuts: Ctrl+P / Ctrl+R / Ctrl+,')}</p>`}<p class="hint centered">QuotaPip · ${VERSION}</p>`
}

function planning(s){
  if(s.prefs.private)return `<div class="empty">${btn('toggle-private',t('显示读数','Show readings'),'eye','outline')}</div>`
  const grants=s.accounts.filter(a=>!a.hidden&&(a.grant||providers[a.kind].offer))
  const end=a=>a.grant?.expires||a.rows.find(r=>r.window==='expiry')?.reset||Infinity
  grants.sort((a,b)=>end(a)-end(b))
  const first=grants.find(a=>isExpiringSoon(a,s.now))
  return `${targetPanel(s)}
    ${budgetPanel(s)}
    ${pacePanel(s)}
    ${!s.prefs.history&&!s.sample?btn('go',t('设置本地趋势','Configure local trends'),null,'outline wide','settings'):''}
    ${caption(t('活动赠额','Promotional credits'),btn('grant',t('记录赠额','Add credit'),null,'link','',s.sample))}
    ${first?`<p class="hint">${esc(nameOf(first))} · ${t('即将到期，可优先安排符合限制的任务。','Expires soon. Consider eligible tasks first.')}</p>`:''}
    ${grants.length?`<div class="list">${grants.map(a=>accountLine(a,s)).join('')}</div>`:`<p class="hint">${t('记录剩余金额和到期日，避免忘记使用。','Track the amount and expiry date of your credits.')}</p>`}`
}

function history(s){
  const all=[]
  if(!s.prefs.private && !s.sample){
    const {range,indices}=statsContext(s)
    for(const a of s.accounts.filter(a=>!a.hidden&&(!s.statsAccount||s.statsAccount===a.id))){
      const points=(s.history[a.id]||[]).filter(p=>p.at>=range[indices[0]]&&p.at<range[indices.at(-1)+1])
      if(!points.length) continue
      for (const last of points.at(-1).values) {
        if(s.statsPool&&last.key!==s.statsPool)continue
        if(a.muted?.some(pool=>last.key.startsWith(pool+'/')))continue
        const data=points.map(p=>({at:p.at,r:p.values.find(v=>v.key===last.key)})).filter(v=>v.r && (v.r.remaining!=null||v.r.amount!=null) && Number.isFinite(v.r.remaining??Number(v.r.amount)))
        if(!data.length) continue
        const values=data.map(({r})=>r.remaining??Number(r.amount))
        const min=Math.min(...values),max=Math.max(...values)
        const fmtVal=v=>{
          if(last.remaining!=null) return percentage(v)
          const prefix=({CNY:'¥',USD:'$',credits:''})[last.currency]??(last.currency?last.currency+' ':'')
          return prefix+v
        }
        const path=data.map(({at,r},i)=>{
          const x=4+300*(at-data[0].at)/Math.max(1,data.at(-1).at-data[0].at)
          const y=max===min?31:56-50*(values[i]-min)/(max-min)
          const split=!i||r.reset!==data[i-1].r.reset||at-data[i-1].at>Math.max(s.prefs.interval*120,1800)
          return (split?'M':'L')+x.toFixed(2)+' '+y.toFixed(2)+(split?'h0.1':'')
        }).join('')
        const [pool,window]=last.key.split('/')
        all.push(`<article class="reading list"><div class="between"><b>${esc(nameOf(a))}</b><strong>${esc(displayValue({...last,pool}))}</strong></div>
        <small>${esc(metric({pool,window}))} · ${esc(last.currency||'%')} · ${t('共 '+data.length+' 次',data.length===1?'1 reading':data.length+' readings')}</small>
        <svg class="spark" aria-hidden="true" viewBox="0 0 308 62"><path d="${path}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>
        <div class="between"><small>${time(data[0].at,true)}</small><small>${time(data.at(-1).at,true)}</small></div>
        <small>${t('最低','Min')} ${esc(fmtVal(min))} · ${t('最高','Max')} ${esc(fmtVal(max))}</small></article>`)
      }
    }
  }
  const emptyTitle=s.sample?t('样例不会留下记录','Demo data isn’t saved'):s.prefs.private?t('隐私模式已开启','Privacy mode is on'):t('还没有趋势记录','No readings saved yet')
  const emptyHint=s.sample?t('退出样例后连接真实账户即可开始记录。','Exit demo and connect an account to start recording.'):s.prefs.private?t('关闭隐私模式后即可查看本机趋势记录。','Turn off privacy mode to view local trend readings.'):s.prefs.history?t('趋势记录已开启，密钥账户下次成功刷新后将在这里显示。','Trends are enabled. Your next successful key-based refresh will appear here.'):t('在设置中开启趋势，密钥账户下次成功刷新后将在这里显示。','Enable trends in Settings. Your next successful key-based refresh will appear here.')
  const emptyAction=s.prefs.private?btn('toggle-private',t('显示读数','Show readings'),'eye','outline'):btn('go',t('前往设置','Settings'),'settings','outline','settings')
  return `${statsSection(s)}${expenseSummary(s)}
    ${!s.prefs.private&&!s.sample?caption(t('账户历史','Account history'))+`<p class="hint">${t('最多保留最近 30 天的本机读数。余额变化不等于实际花费。','Up to 30 days of local readings. Balance changes are not a bill.')}</p>`:''}
    ${all.join('')||`<div class="empty">${icon(s.prefs.private?'hidden':'chart',32)}<b>${emptyTitle}</b><p class="hint">${emptyHint}</p>${emptyAction}</div>`}
    ${!s.sample&&!s.prefs.private&&Object.keys(s.history).length?btn('clear',t('清除历史','Clear history'),'trash','link danger'):''}`
}

export function diagnosticsText(s) {
  const lines = [
    `QuotaPip ${VERSION}`,
    `platform: ${s.mac ? 'macOS' : 'other'}`,
    `build: ${s.localMeters ? 'personal-local-links' : 'standard'}`,
    `interval: ${s.prefs.interval}m`,
    `privacy: ${s.prefs.private ? 'on' : 'off'}`,
    `tokens: ${s.prefs.tokens ? 'on' : 'off'}`,
    `proxy: ${s.proxy ? 'detected' : 'none'}`,
    `clis: ${(s.detected || []).filter(k => Object.hasOwn(providers, k) && providers[k].cli).join(', ') || 'none'}`,
    `sources:`
  ]
  const liveAccounts = s.accounts.filter(a => !a.sample)
  if (!liveAccounts.length) {
    lines.push('- none')
  } else {
    for (const a of liveAccounts) {
      const err = stale(a, s.prefs.interval, s.now)
      const rel = a.at ? `${Math.max(0, s.now - a.at)}s ago` : 'never'
      const next = err === 'auth' ? 're-sign in via official tool'
        : err === 'limited' ? 'wait for cooldown'
        : err === 'missing' ? 'install official CLI'
        : err === 'format' ? 'check tool version'
        : err ? 'retry later'
        : 'ok'
      lines.push(`- ${a.kind}: status=${err||'ok'} last_ok=${rel} hidden=${!!a.hidden} action="${next}"`)
    }
  }
  return lines.join('\n')
}

function diagnosticsPage(s) {
  const text = diagnosticsText(s)
  return `<p class="hint">${t('仅含版本、平台、来源类别、状态码、相对时间与下一步建议。不含账号别名、本机路径、密钥或响应正文。','Contains only version, platform, source category, status code, relative age and next steps. No aliases, paths, keys or responses.')}</p>
    <pre class="diag-box">${esc(text)}</pre>
    <div class="buttons"><button class="primary" data-do="copy-diag">${t('复制诊断摘要','Copy summary')}</button><button class="outline" data-do="diag-save">${t('保存 .txt','Save .txt')}</button></div>`
}

export function view(s){
  const a=s.accounts.find(v=>v.id===s.selected)
  if(s.page==='glance')return header(s)+privacyBanner(s)+`<section id="body" class="glance">${glance(s)}</section>
    ${navigation(s)}`
  const pages={home:()=>dashboard(s),recover:()=>recoverPage(),
    'onboard-sources':()=>onboardSources(s),
    diagnostics:()=>diagnosticsPage(s),
    plan:()=>planning(s),tokens:()=>tokenPage(s),grant:()=>grantForm(a),add:()=>add(s),manage:()=>manage(s),settings:()=>settings(s),privacy:()=>privacy(s),history:()=>history(s),connect:()=>connection(s),detail:()=>detail(s,a),
    rename:()=>!a?dashboard(s):`<form id="rename">${aliasInput(a.label)}<button type="submit" class="primary wide">${t('保存','Save')}</button></form>`,
    remove:()=>!a?dashboard(s):`<div class="empty"><b>${esc(nameOf(a,s.prefs.private))}</b><p class="hint">${t('仅删除本应用保存的凭据、设置与账户历史，不会注销官方工具或删除原始日志。','Removes only QuotaPip’s saved key, settings and history. Original sign-in and tool logs stay intact.')}</p>${btn('back',t('先保留','Keep'),null,'outline')}${btn('confirm-remove',t('确认断开','Disconnect'),null,'link danger',a.id,a.removing)}</div>`,
    clear:()=>`<div class="empty"><p>${t('删除所有本机趋势记录？','Delete all local trends?')}</p>${btn('back',t('先保留','Keep'),null,'outline')}${btn('confirm-clear',t('确认清除','Delete'),null,'link danger')}</div>`}
  const tab=['home','settings','history','plan','privacy'].includes(s.page)
  const body = (pages[s.page] || pages.home)()
  return header(s)+privacyBanner(s)+`<section id="body" class="${s.page}">${body}</section>`+(tab?navigation(s):'')
}
