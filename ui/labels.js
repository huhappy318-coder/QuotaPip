import {providers, percentage} from './model.js'

export let zh = false
export function language(lang) {
  zh = lang === 'zh' || (lang === 'system' && /^zh/i.test(navigator.language))
  document.documentElement.lang=zh?'zh-CN':'en'
}
export function t(c,e) { return zh ? c : e }
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}
export function time(at, date=false) {
  if (!at) return t('未提供','Not provided')
  const fmt={hour:'2-digit',minute:'2-digit',hourCycle:'h23'}
  if(date) Object.assign(fmt,{month:'short',day:'numeric'})
  return new Date(at*1000).toLocaleString(t('zh-CN','en-US'),fmt)
}
export function timeWithZone(at, now=Math.floor(Date.now()/1000)) {
  if (!at) return t('未提供','Not provided')
  const d = new Date(at*1000), n = new Date(now*1000)
  const sameDay = d.getFullYear()===n.getFullYear() && d.getMonth()===n.getMonth() && d.getDate()===n.getDate()
  const fmt={hour:'2-digit',minute:'2-digit',hourCycle:'h23'}
  if (!sameDay) Object.assign(fmt,{month:'short',day:'numeric'})
  if (d.getFullYear()!==n.getFullYear()) fmt.year='numeric'
  return d.toLocaleString(t('zh-CN','en-US'),fmt)
}
export function countdown(reset,now) {
  if(!reset) return t('未提供重置时间','No reset time provided')
  if(reset<=now) return t('到重置时间了，正在确认','Reset time passed · confirming')
  const secs=reset-now
  if(secs<60) return t('即将重置','Resetting soon')
  const mins=Math.ceil(secs/60)
  const d=Math.floor(mins/1440), h=Math.floor(mins/60)%24, m=mins%60
  const value=d
    ? (h?t(`${d} 天 ${h} 小时`,`${d}d ${h}h`):t(`${d} 天`,`${d}d`))
    : h
      ? (m?t(`${h} 小时 ${m} 分钟`,`${h}h ${m}m`):t(`${h} 小时`,`${h}h`))
      : t(`${m} 分钟`,`${m}m`)
  return t(value+'后重置','Resets in '+value)
}
export function cooldownLeft(retry, now) {
  if (!retry || retry <= now) return ''
  const secs = retry - now
  if (secs < 60) return t(`还需 ${secs} 秒`,`${secs}s left`)
  const mins = Math.ceil(secs / 60)
  return t(`还需 ${mins} 分钟`,`${mins}m left`)
}
export function windowName(w) {
  return ({'5h':t('5 小时','5h'),weekly:t('每周','Weekly'),'7d':t('7 天','7d'),
    daily:t('每日','Daily'),monthly:t('每月','Monthly'),balance:t('余额','Balance'),
    spent:t('累计已用','Spent'),unknown:t('周期未知','Unknown window')})[w]??w
}
export function metric(row) {
  if (!row) return '—'
  if (row.pool==='manual') return t('手填赠额','Manual credit')
  if (row.pool==='offer')return t('活动赠额','Promo credit')
  if (row.pool==='estimated')return t('估算已用','Estimated use')
  if (row.pool==='cap')return t('额度上限','Limit')
  return ({credits:t('额外积分','Credits'),keyBudget:t('此密钥预算','Key budget'),usage:t('累计已用','Spent'),
    cash:t('充值余额','Cash'),gift:t('赠金','Grants'),
    spent:t('已使用','Spent'),voucher:t('代金券','Vouchers'),wallet:t('账户余额','Balance')})[row.pool]||windowName(row.window)
}
export function displayValue(row, mask=false) {
  if (!row) return '—'
  if (mask) return '•••'
  if (row.remaining!=null) return percentage(row.remaining)
  if (row.amount==null) return '—'
  const prefix=({CNY:'¥',USD:'$',credits:''})[row.currency]??row.currency+' '
  return (row.pool==='offer'?'≈ ':'')+prefix+row.amount
}
export function nameOf(a, mask=false) {
  if (a.kind==='grant') return mask?t('活动赠额','Grant'):a.label
  if (mask) return providers[a.kind].name
  let alias=a.label
  if(a.sample) alias=({Studio:t('工作室','Studio'),Team:t('团队','Team'),Personal:t('个人','Personal')})[alias]||alias
  const region=providers[a.kind].region
  return providers[a.kind].name+(region&&!a.sample?' '+region:'')+(alias?' · '+alias:'')
}
export function issue(code) {
  return ({
    expired:t('已到期','Expired'),
    muted:t('模型均已隐藏','All models hidden'),
    grant:t('请检查金额和到期时间','Check amount and expiry'),
    auth:t('请重新登录或更换密钥','Sign in again or replace the key'),
    denied:t('权限不足，请核对账户','Check account permissions'),
    limited:t('已限流，稍后再试','Rate limited · Try later'),
    timeout:t('查询超时','Request timed out'),
    network:t('暂时连不上','Can’t connect'),
    missing:t('未找到命令行工具','CLI not found'),
    cli:t('请检查原工具的登录状态','Check your CLI sign-in'),
    format:t('无法识别返回数据','Unrecognized response'),
    service:t('服务暂时不可用','Service unavailable'),
    old:t('数据已过期','Out of date'),
    pending:t('到重置时间了，正在确认','Reset time passed · confirming'),
    vault:t('无法访问系统凭据库','Secure storage unavailable'),
    redirect:t('重定向已拦截','Redirect blocked'),
    storage:t('本机存储不可用，未保存','Local storage unavailable'),
    download:t('未保存。请检查下载文件夹权限和可用空间。','Not saved. Check Downloads folder permissions and free space.'),
    invalid:t('请检查密钥格式','Check the key format'),
    startup:t('无法更改开机启动','Login setting unavailable'),
    notify:t('请检查系统通知权限','Check notification permissions'),
    empty:t('尚未读取','Not checked'),
    browser:t('请在桌面应用中连接','Connect in the desktop app'),
    unsupported:t('当前平台暂不支持','Not supported on this platform')
  })[code]||t('读取失败，请重试','Unable to check · Retry')
}
