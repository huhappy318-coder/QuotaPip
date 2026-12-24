import {icon, landscape} from './art.js'
import {providers, primary, mainReading, tighterWindow, isExpiringSoon, keyOf, stale, stateOf, percentage, visibleReadings} from './model.js'
import {t, esc, time, timeWithZone, countdown, cooldownLeft, nameOf, windowName, metric, displayValue, issue} from './labels.js'
import {enabled,pet,todayText,shortcut,tokenPage,glancePlot} from './meter.js'

const VERSION = '1.0.0-rc.2'

function btn(action, text, glyph, cls='plain', id='', disabled=false) {
  return `<button class="${cls}" data-do="${action}" data-id="${esc(id)}" ${disabled?'disabled':''} aria-label="${esc(text)}" title="${esc(text)}">${glyph?icon(glyph):''}${cls.includes('icon')?'':esc(text)}</button>`
}

function badge(kind) {
  if(kind==='grant') return `<span class="service" aria-hidden="true">${icon('wallet',20)}</span>`
  const info=providers[kind]
  const monogram=({codex:'C',grok:'G',opus:'O',agy:'A',minimax:'M','minimax-int':'M',deepseek:'D',kimi:'K','kimi-int':'K',openrouter:'O',siliconflow:'S','siliconflow-int':'S'})[kind]
  return `<span aria-hidden="true" class="service ${kind.split('-')[0]}" title="${info.name}">${monogram}</span>`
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
    ${btn('go',t('设置','Settings'),'settings','icon','settings')}${btn('hide',t('收起','Hide'),'close','icon')}</header>`
  const top=['home','settings','history','recover'].includes(s.page)
  const label=({home:'QuotaPip',recover:t('恢复设置','Recover settings'),'onboard-sources':t('选择来源','Choose sources'),grant:t('手填赠额','Manual credit'),settings:t('设置','Settings'),history:t('趋势','Trends'),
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
    ${s.page==='detail' || s.page==='history' || s.page==='tokens'?privToggle:''}
    ${s.native?btn('hide',t('收起至托盘','Hide panel'),'close','icon'):''}
  </header>`
}

function navigation(s) {
  return `<nav>${[['home','home',t('概览','Overview')],['history','chart',t('趋势','Trends')],['settings','settings',t('设置','Settings')]].map(([p,g,title])=>
    `<button data-do="go" data-id="${p}" ${s.page===p?'aria-current="page"':''}>${icon(g,19)}${title}</button>`).join('')}</nav>`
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

function welcome(s) {
  const skipped = !!s.prefs.onboarded
  const found = s.detected.length
  if (skipped) {
    return `<div class="welcome">
      <div class="hero intro compact-hero">${landscape('full',s.prefs.mascot)}
        <div class="hero-text"><b class="eyebrow">${t('尚未连接账户','No accounts yet')}</b>
          <strong>${t('随时可以开始。','Ready when<br>you are.')}</strong></div>
      </div>
      ${caption(t('选择方式','Get started'))}
      <div class="list">
        ${s.detected.map(k=>`<button class="line" data-do="select" data-id="${k}">${badge(k)}
          <span class="grow"><b>${providers[k].name}</b><small>${t('已发现 · 登录待确认','Installed · Sign-in unverified')}</small></span>
          <span class="action">${t('连接','Connect')}</span>${icon('right',15)}</button>`).join('')}
        <button class="line" data-do="add">${icon('add',22)}<span class="grow"><b>${found?t('更多来源','More sources'):t('添加账户','Add an account')}</b><small>MiniMax · DeepSeek · Kimi · OpenRouter · SiliconFlow</small></span>${icon('right',15)}</button>
      </div>
      <button class="outline wide" data-do="demo">${t('先看样例','Explore a demo')} ${icon('right',15)}</button>
      <p class="hint centered">${icon('shield',14)}${t('关掉窗口后，仍可从菜单栏或托盘找回。','After closing, reopen from the menu bar or tray.')}</p>
    </div>`
  }
  return `<div class="welcome">
    <div class="hero intro">${landscape('full',s.prefs.mascot)}
      <div class="hero-text"><b class="eyebrow">${s.prefs.mascot?t('你好，我是皮皮','Hello, I’m Pip'):t('欢迎','Welcome')}</b>
        <strong>${t('把常用 AI 的余量<br>放到桌上。','Your everyday AI<br>limits, at a glance.')}</strong></div>
    </div>
    <button class="primary wide" data-do="onboard-scan">${t('查找本机工具','Find local tools')}</button>
    <button class="outline wide" data-do="demo">${t('先看样例','Explore a demo')} ${icon('right',15)}</button>
    <button class="link wide centered-link" data-do="add">${t('连接按量账户','Connect a pay-as-you-go account')}</button>
    <p class="hint centered">${icon('shield',14)}${t('关掉窗口后，可从菜单栏或托盘图标找回皮皮。经你允许才查询额度，不读取对话。','Reopen Pip anytime from the menu bar or tray. Your permission first — no chats read.')}</p>
  </div>`
}

function onboardSources(s) {
  const cliKinds = ['codex','agy',...(s.mac?['grok']:[])]
  const cards = cliKinds.map(k => {
    const installed = s.detected.includes(k)
    const connected = s.accounts.some(a => a.kind === k)
    const desc = k==='codex'?t('通过 codex app-server 读取当前登录额度（可能联网）','Reads current login via codex app-server (may use network)'):
      k==='grok'?t('实验性读取 Grok 英文仪表盘周比例（可能联网）','Experimental Grok dashboard weekly reader (may use network)'):
      t('通过 agy usage --json 读取模型组额度（可能联网）','Reads model group quotas via agy usage --json (may use network)')
    const status = connected ? t('已连接','Connected')
      : installed ? t('已发现 · 登录待确认','Installed · Sign-in unverified')
      : t('未发现','Not found')
    const skipped = !connected && s.skippedTools?.has(k)
    if (skipped) {
      return `<div class="onboard-card skipped-card">
        <div class="between">${badge(k)}<div class="grow"><b>${providers[k].name}</b><small>${t('已暂时跳过','Skipped for now')}</small></div>${btn('onboard-unskip-tool',t('恢复','Show'),null,'link',k)}</div>
      </div>`
    }
    return `<div class="onboard-card">
      <div class="between">${badge(k)}<div class="grow"><b>${providers[k].name}</b><small>${esc(status)}</small></div></div>
      <p class="hint">${esc(desc)}</p>
      <div class="buttons">
        ${connected ? `<span class="meta">${icon('check',14)} ${t('已添加','Added')}</span>`
          : installed ? btn('select',t('允许查询额度','Allow quota checks'),null,'primary',k)
          : btn('detect',t('重新检查','Check again'),null,'outline')}
        ${!connected ? btn('onboard-skip-tool',t('稍后再说','Skip for now'),null,'link',k) : ''}
      </div>
    </div>`
  }).join('')
  const tokenNote = s.mac ? `<div class="onboard-card">
    ${toggle('tokens',t('同时统计本机 Token 用量','Also count local tokens'),!!s.prefs.tokens)}
    <p class="hint">${t('仅本机读取 Codex、Grok、Claude Code 和反重力日志中的计量字段，文件本身含对话正文但会被跳过。默认关闭，可随时在设置里关闭。','Reads only meter fields from local Codex, Grok, Claude Code and Antigravity logs. Files contain chat text, which is skipped. Off by default and toggleable in Settings.')}</p>
  </div>` : ''
  return `<p class="hint">${t('发现工具不等于已登录。未登录时请先在官方工具登录，再点“我已登录，重新检查”。','Installed does not mean signed in. Sign in with the official tool first, then recheck.')}</p>
    <div class="onboard-list">${cards}${tokenNote}</div>
    <div class="buttons">
      ${btn('detect',t('我已登录，重新检查','I signed in, check again'),'sync','outline')}
      ${btn('onboard-skip',t('暂不连接','Skip for now'),null,'link')}
    </div>
    <button class="link wide centered-link" data-do="add">${t('改用 API 密钥连接按量账户','Connect an API key account instead')}</button>`
}

function expiry(a, now=Math.floor(Date.now()/1000)) {
  if(!a.grant.expires) return t('到期时间未知','Expiry unknown')
  const when=timeWithZone(a.grant.expires,now)
  return a.grant.expires<=now?t('已于 '+when+' 到期','Expired '+when):t('到期 ','Expires ')+when
}

function offerExpiry(row, now=Math.floor(Date.now()/1000)){
  if(!row?.reset)return t('到期时间未知','Expiry unknown')
  const d=new Date(row.reset*1000)
  const date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
  return row.reset<=now?t('已于 '+date+' 到期','Expired '+date):t(date+' 到期','Expires '+date)
}

function glance(s){
  const p=s.prefs, active=s.accounts.filter(a=>!a.hidden)
  if(!active.length)return dashboard(s)
  const pinned=primary(active,p.pin)
  const checked=active.filter(a=>a.at&&!a.grant).map(a=>a.at)
  const hasError=active.some(a=>!a.busy&&stale(a,p.interval,s.now))
  const heading=s.busy?t('正在查看额度…','Checking quotas…'):p.private?t('已隐藏读数','Readings hidden'):hasError?t('有读数待确认','Check older readings'):t('模型额度','AI allowances')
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
      else if(a.kind==='opus'){
        const cap=row.parts.find(([name])=>name==='cap')?.[1]?.replace('USD ','$')?.replace(/\.00$/,'')
        note=t('单位待核实','Est.')+(cap?' · '+t('上限 ','Cap ')+cap:'')+' · '+offerExpiry(row,s.now)
      }else if(providers[a.kind].wallet)note=row.available===false?t('当前不可用','Unavailable'):t('钱包余额 · 按量付费','Wallet · Pay as you go')
      else if(row.remaining!=null){
        if(tight&&tight!==row){
          const prefix=tight.remaining===0?t('受限 · ','Limited · '):''
          note=prefix+windowName(tight.window)+t(' 剩余 ',' left ')+displayValue(tight)+(tight.reset?' · '+countdown(tight.reset,s.now):'')
        }else if(hour&&hour!==row){
          note=t('5 小时剩余 ','5h left ')+displayValue(hour)+(hour.reset?' · '+timeWithZone(hour.reset,s.now)+t(' 重置',' reset'):'')
        }else{
          note=row.reset?timeWithZone(row.reset,s.now)+t(' 重置',' reset'):t('未提供重置时间','No reset time provided')
        }
        if(cash)note+=t(' · 积分 ',' · Credits ')+displayValue(cash)
      }else note=metric(row)
      const unit=p.private||error&&error!=='pending'?'':row.remaining!=null?windowName(row.window)+t('剩余',''):a.kind==='opus'?t('赠额','Offer'):''
      const cls=p.private?'old':error?'old':(row.remaining!=null&&row.remaining<=p.threshold)||(tight&&tight.remaining<=p.threshold)||isExpiringSoon(a,s.now)?'low':'full'
      const focus=pool?a.rows.indexOf(row):-1
      const target=a.id+'~'+focus
      const value=`<span class="quick-num"><small>${esc(unit)}</small>${esc(main)}</span>`
      const pinAria=p.private?t('固定到皮皮','Pin to Pip'):t('固定 ','Pin ')+title
      return `<div class="quick-row ${cls} ${selected?'chosen':''}">
        <button class="quick-pin" data-do="quick-pin" data-id="${esc(target)}" aria-pressed="${selected}" title="${esc(t('固定到皮皮','Pin to Pip'))}" aria-label="${esc(pinAria)}">
          ${badge(a.kind)}${selected?icon('pin',12):''}
        </button>
        <button class="quick-reading" data-do="detail" data-id="${esc(a.id)}">
          <span class="quick-first"><b${p.private?'':` title="${esc(title)}"`}>${esc(title)}</b>${value}</span>
          <small>${esc(note)}</small>
          ${!error&&!p.private&&row.remaining!=null?progress(row,cls,true):''}
        </button>
      </div>`
    }).join('')
  }).join('')
  const lead=enabled(s)?`<button class="quick-total" data-do="tokens">
    <strong>${todayText(s)} ${icon('right',14)}</strong><small>${hasError?heading:t('仅本机 · '+active.filter(a=>!a.grant).length+' 源','Local · '+active.filter(a=>!a.grant).length+' src')} · ${p.private?updated:checked.length?time(Math.max(...checked)):updated}</small>${glancePlot(s)}</button>`:
    `<div><strong>${heading}</strong><small>${updated}</small></div>`
  return `<div class="quick-head">${lead}${p.mascot?landscape(p.private?'private':hasError?'old':'full',true):''}${p.private?'':pet(s)}</div>
    ${showTip?`<div class="onboard-tip" role="status"><span>${t('点左侧图标固定到皮皮，点数字看详情','Pin via icon · click reading for details')}</span><button class="icon" data-do="dismiss-tip" aria-label="${t('知道了','Dismiss')}">${icon('close',14)}</button></div>`:''}
    <div class="list quick-list">${list}</div>
    ${showTip?'':`<p class="hint centered">${t('点图标固定到皮皮，点读数看详情','Pin with the icon or click a reading for details')}</p>`}`
}

function dashboard(s) {
  const {prefs:p, accounts,now}=s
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
  const more=accounts.filter(a=>a!==current && !a.hidden)
  const others=more.filter(a=>!providers[a.kind].wallet && !a.grant && !providers[a.kind].offer)
  const offers=more.filter(a=>providers[a.kind].offer)
  const grants=more.filter(a=>a.grant)
  const money=more.filter(a=>providers[a.kind].wallet)
  const mainExtra=current.kind==='agy' && row?row.pool.replace(' Models','').replace('Claude and GPT models','Claude / GPT'):''
  const tight=tighterWindow(current,row,p.threshold)
  const only=visibleReadings(current).filter(x=>x!==row && !stale(current,p.interval,now,x))
  const secondaryRow=tight||only?.[0]
  const name=nameOf(current,p.private)
  const subline=p.private?t('隐私模式','Privacy mode'):current.grant?t('手填 ','Manual ')+time(current.at,true):current.at?t('上次成功 ','Last ok ')+time(current.at):t('未同步','Not synced')
  const manage=s.sample?'':btn('manage',t('管理','Manage'),null,'link')
  return `<button class="hero ${state} ${s.celebrate&&!p.private?'restored':''}" data-do="detail" data-id="${current.id}">
     ${landscape(p.private?'private':state,p.mascot)}
     <span class="hero-text">
       <span class="eyebrow">${icon('pin',14)}<span>${esc(name)}</span></span>
       <span class="measure ${amountOnly?'money':''}${amountOnly&&amount.length>10?' long':''}"><strong>${p.private?'•••':live?esc(amount):'—'}</strong><small>${esc(left)}</small></span>
       ${live && !p.private && error!=='pending' ? progress(row,state,true):''}
       <span class="hero-note">${icon(error?'warn':'clock',14)}${esc(note)}</span>
       <span class="hero-sub">${mainExtra&&!p.private?esc(mainExtra)+' · ':''}${esc(subline)}</span>
     </span>
  </button>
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
  const rowLabel=nameOf(a,mask)
  return `<button class="line ${current}" data-do="detail" data-id="${a.id}">${badge(a.kind)}
    <span class="grow"><b${mask?'':` title="${esc(rowLabel)}"`}>${esc(rowLabel)}</b><small>${detail}</small></span>
    <span class="value">${mask?'•••':err&&err!=='pending'?icon('warn',19):esc(displayValue(row,false))}</span>${icon('right',15)}</button>`
}

function add(s) {
  const items=Object.keys(providers).filter(k=>k!=='grok'||s.mac)
  function options(k) {
    const item=providers[k]
    const connected=item.cli && s.accounts.some(a=>a.kind===k)
    const found=s.detected.includes(k)
    const note=connected?t('已连接','Connected'):item.cli?(found?t('已发现 · 登录待确认','Installed · Sign-in unverified'):t('未发现 · 查看说明','Not found · Learn more')):item.host
    return `<button class="line" data-do="select" data-id="${k}" ${connected?'disabled':''}>${badge(k)}
      <span class="grow"><b>${item.name} ${item.region?region(item.region):''}</b><small>${note}</small></span>
      ${icon(connected?'check':'right',17)}</button>`
  }
  return `${caption(t('本机工具','On this computer'),btn('detect',t('重新检测','Check again'),null,'link'))}<div class="list">${items.filter(k=>providers[k].cli).map(options).join('')}</div>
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
  const sourceRationale = a.kind==='opus'?t('个人活动赠额，按美分估算。来源未注明单位，实际金额以活动页为准。','Personal offer. Estimated in cents because the source omits the unit. Confirm with the provider.'):
    a.kind==='grok'?t('Grok CLI · 英文仪表盘，按周已用比例换算。格式变化时会停止重试。','Grok CLI · Converted from weekly dashboard usage. Stops retrying on layout changes.'):
    a.kind==='deepseek'?t('DeepSeek 钱包余额独立于订阅，充值与赠金为分项，不重复相加。','DeepSeek wallet is separate from subscriptions; cash and grants are sub-items, not added twice.'):
    a.kind==='agy'?t('按官方工具返回的共享模型组分别展示，同组多个模型共用同一额度池。','Shared model groups from official CLI; models in a group share one pool.'):
    providers[a.kind].cli?t('官方 CLI · 仅跟随当前登录，不会伪造多个账户。','Official CLI · Follows current login only.'):
    esc(providers[a.kind].host)
  const lastOk=a.grant?t('上次手填 ','Last entry '):t('上次成功 ','Last success ')
  const expiryNote=!p.private&&(a.grant?expiry(a,s.now):a.kind==='opus'?offerExpiry(a.rows[0],s.now):'')
  return `<div class="profile">${badge(a.kind)}<strong>${esc(nameOf(a,p.private))}</strong></div>
    ${err&&err!=='pending'?`<div class="info alert" role="alert">${icon('warn',18)}<p>${issue(err)}${a.at&&err!=='muted'?' · '+t('下方为上次读数','Previous values below'):''}${p.private?'':a.error==='limited'&&a.retry>s.now?' · '+cooldownLeft(a.retry,s.now):a.retry>s.now?' · '+time(a.retry)+t(' 后重试',' retry'):''}</p></div>`:''}
    ${items?`<div class="list">${items}</div>`:''}
    <div class="buttons">${btn('pin',pinned?t('已固定','Pinned'):t('固定到顶部','Pin to top'),'pin','outline',a.id,pinned||a.hidden)}
    ${a.grant?btn('grant',t('修改赠额','Edit credit'),null,'outline',a.id,p.private):btn('retry',a.busy?t('正在检查','Checking'):(err==='auth'?t('我已登录，重试','Signed in · Retry'):t('刷新','Refresh')),'sync','outline',a.id,!!a.busy||a.hidden||(a.error==='limited'&&a.retry>s.now))}</div>
    <p class="hint">${lastOk}${a.at&&!p.private?timeWithZone(a.at,s.now):p.private?'•••':'—'}${a.sample?' · '+t('样例','Demo'):''}${expiryNote?' · '+esc(expiryNote):''}${!a.sample&&!a.grant&&!p.private?'<br>'+esc(nextCheck(s,a)):''}</p>
    ${shortcut(s,a.kind)}
    <details class="rationale"><summary>${t('数据来源与说明','Source & details')}</summary>
      <p class="hint">${sourceRationale}${expiryNote?'<br>'+esc(expiryNote):''}</p>
    </details>
    ${!a.sample?`<p class="hint">${t('固定仅改变显示，不会切换原工具的账户。','Pinning only changes this display, never your login.')}</p>
      ${p.private?`<p class="hint">${t('关闭隐私遮挡后可编辑或断开账户。','Turn off privacy mode before editing or disconnecting an account.')}</p>`:''}
      <div class="buttons">${btn('rename',t('修改别名','Rename'),null,'link',a.id,p.private)}${btn('remove',t('断开并清除','Disconnect'),'trash','link danger',a.id,p.private)}</div>`:''}`
}

function manage(s){
  return `<p class="hint">${t('调整显示顺序。隐藏只暂停刷新与提醒，不删除凭据或历史；随时可恢复。','Reorder accounts. Hiding pauses updates and alerts without deleting keys or history.')}</p>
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
function settings(s){
  const p=s.prefs, sys=['system',t('跟随系统','System')]
  return `<div class="list">
    <button class="line setting" data-do="manage"><span class="grow">${t('账户与顺序','Accounts & order')}</span>${s.accounts.length} ${icon('right',16)}</button>
    ${choice('interval',t('刷新间隔','Refresh interval'),p.interval,[0,5,15,30,60].map(n=>[n,n?n+t(' 分钟',' min'):t('手动','Manual')]))}
    ${toggle('private',t('隐藏别名和数字','Hide labels & values'),p.private)}
    </div>
    ${caption(t('外观','Appearance'))}<div class="list">
    ${choice('lang','语言 · Language',p.lang,[sys,['zh','简体中文'],['en','English']])}
    ${choice('theme',t('主题','Theme'),p.theme,[sys,['light',t('浅色','Light')],['dark',t('深色','Dark')]])}
    ${toggle('mascot',t('显示小水獭','Show Pip'),p.mascot)}
    ${s.mac?choice('trayMode',t('菜单栏显示','Menu bar label'),p.trayMode||'main',[['main',t('主账户','Pinned account')],['tightest',t('最紧两项','Two tightest')],['icon',t('仅图标','Icon only')]],s.sample):''}
    ${s.mac?toggle('orb',t('桌面悬浮球','Floating Pip'),p.orb,s.sample):''}
    ${s.mac?choice('orbSize',t('浮球大小','Pip size'),p.orbSize||'standard',[['small',t('小巧','Small')],['standard',t('标准','Standard')],['large',t('醒目','Large')]],s.sample||!p.orb):''}
    ${s.mac?toggle('orbSnap',t('边缘吸附','Snap to edges'),p.orbSnap!==false,s.sample||!p.orb):''}
    ${s.mac?toggle('orbDim',t('闲置淡化 (70%)','Idle dim (70%)'),!!p.orbDim,s.sample||!p.orb):''}
    ${s.mac?toggle('orbFullscreenHide',t('全屏时退避','Hide in fullscreen'),p.orbFullscreenHide!==false,s.sample||!p.orb):''}
    ${s.mac?toggle('orbScroll',t('滚轮切换账户','Scroll to switch'),p.orbScroll!==false,s.sample||!p.orb):''}
    ${s.mac?`<button class="line setting" data-do="orb-reset" ${s.sample||!p.orb?'disabled':''}><span class="grow">${t('恢复浮球默认位置','Reset Pip position')}</span>${icon('pin',15)}</button>`:''}
    ${s.mac?toggle('tokens',t('本机 Token 统计','Local token usage'),!!p.tokens,s.sample):''}
    ${s.mac?toggle('claudeLocalTokens',t('含 Claude Code 通用日志','Include Claude Code logs'),!!p.claudeLocalTokens,s.sample||!p.tokens):''}
    </div>
    ${s.mac?`<p class="hint">${t('拖动皮皮挪位置，滚动切换账户。点水獭看额度，右键可以摸摸它。','Drag to move Pip. Scroll to switch accounts. Click for quotas or right-click to pet Pip.')}</p>
    <p class="hint">${t('仅从本机 Codex、Grok、Claude Code 和反重力日志提取计量字段，跳过对话正文。关闭后立即停止读取。','Reads local counter fields from Codex, Grok, Claude Code and Antigravity logs; skips chat bodies. Stops immediately when off.')}</p>`:''}
    ${caption(t('提醒与记录','Alerts & history'))}<div class="list">
    ${toggle('alerts',t('低额度通知','Low balance alerts'),p.alerts,s.sample)}
    ${choice('threshold',t('剩余阈值','Low threshold'),p.threshold,[10,20,30].map(n=>[n,n+'%']))}
    ${toggle('recovery',t('额度恢复提醒','Reset alerts'),p.recovery,s.sample)}
    ${choice('expiryAlertHours',t('赠额到期提醒','Credit expiry alert'),p.expiryAlertHours||0,[[0,t('关闭','Off')],[24,t('提前 24 小时','24h before')],[72,t('提前 3 天','3 days before')]],s.sample)}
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
    <button class="line setting" data-do="export-config" ${s.sample||p.private?'disabled':''} title="${esc(p.private?t('隐私模式下已禁用导出','Export disabled in privacy mode'):t('导出设置 (JSON)','Export settings (JSON)'))}"><span class="grow">${t('导出设置 (JSON)','Export settings (JSON)')}</span>${icon('right',15)}</button>
    <button class="line setting" data-do="import-config" ${s.sample?'disabled':''}><span class="grow">${t('导入设置 (JSON)','Import settings (JSON)')}</span>${icon('right',15)}</button>
    <input type="file" accept="application/json,.json" data-do="import-config-file" aria-label="${esc(t('导入设置文件','Import settings file'))}" hidden>
    <button class="line setting" data-do="diagnostics"><span class="grow">${t('本机诊断摘要','Diagnostics')}</span>${icon('right',15)}</button>
    <button class="line setting" data-do="${s.sample?'demo-exit':'demo'}"><span class="grow">${s.sample?t('退出样例','Exit demo'):t('查看样例','Explore demo')}</span>${icon('right',15)}</button>
    ${s.native?`<button class="line setting" data-do="quit"><span class="grow">${t('退出余量獭','Quit QuotaPip')}</span>${icon('power',16)}</button>`:''}
    </div><p class="hint centered">${t('导出的 JSON 仅含账户结构与偏好，不含 API 密钥。','Exported JSON contains layout and preferences only — no API keys.')}</p>${s.mac?`<p class="hint centered">${t('全局快捷键：⌥⌘Q 显隐面板 · ⇧⌥⌘P 一键隐私 · 面板内 ⌘P / ⌘R / ⌘,','Global: ⌥⌘Q panel · ⇧⌥⌘P privacy · In-app ⌘P / ⌘R / ⌘,')}</p>`:`<p class="hint centered">${t('面板内快捷键：Ctrl+P / Ctrl+R / Ctrl+,','In-app shortcuts: Ctrl+P / Ctrl+R / Ctrl+,')}</p>`}<p class="hint centered">QuotaPip · ${VERSION}</p>`
}

function history(s){
  const all=[]
  if(!s.prefs.private && !s.sample){
    for(const a of s.accounts.filter(a=>!a.hidden)){
      const points=s.history[a.id]||[]
      if(!points.length) continue
      for (const last of points.at(-1).values) {
        if(a.muted?.some(pool=>last.key.startsWith(pool+'/')))continue
        const data=points.map(p=>({at:p.at,r:p.values.find(v=>v.key===last.key)})).filter(v=>v.r && Number.isFinite(v.r.remaining??Number(v.r.amount)))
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
  return `<p class="hint">${t('最近 30 天 · 仅本机保存。余额变化不等于实际花费。','Last 30 days · Stored locally. Balance changes are not a bill.')}</p>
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
    <nav class="quick-footer">${btn('go',t('完整面板','Dashboard'),'home','open-dash','home')}${btn('manage',t('管理账户','Accounts'),'eye','')}${btn('go',t('趋势','Trends'),'chart','','history')}</nav>`
  const pages={home:()=>dashboard(s),recover:()=>recoverPage(),
    'onboard-sources':()=>onboardSources(s),
    diagnostics:()=>diagnosticsPage(s),
    tokens:()=>tokenPage(s),grant:()=>grantForm(a),add:()=>add(s),manage:()=>manage(s),settings:()=>settings(s),history:()=>history(s),connect:()=>connection(s),detail:()=>detail(s,a),
    rename:()=>!a?dashboard(s):`<form id="rename">${aliasInput(a.label)}<button type="submit" class="primary wide">${t('保存','Save')}</button></form>`,
    remove:()=>!a?dashboard(s):`<div class="empty"><b>${esc(nameOf(a,s.prefs.private))}</b><p class="hint">${t('仅删除本应用保存的凭据、设置与账户历史，不会注销官方工具或删除原始日志。','Removes only QuotaPip’s saved key, settings and history. Original sign-in and tool logs stay intact.')}</p>${btn('back',t('先保留','Keep'),null,'outline')}${btn('confirm-remove',t('确认断开','Disconnect'),null,'link danger',a.id,a.removing)}</div>`,
    clear:()=>`<div class="empty"><p>${t('删除所有本机趋势记录？','Delete all local trends?')}</p>${btn('back',t('先保留','Keep'),null,'outline')}${btn('confirm-clear',t('确认清除','Delete'),null,'link danger')}</div>`}
  const tab=['home','settings','history'].includes(s.page)
  const body = (pages[s.page] || pages.home)()
  return header(s)+privacyBanner(s)+`<section id="body" class="${s.page}">${body}</section>`+(tab?navigation(s):'')
}
