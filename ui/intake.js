export const SCHEMA_VERSION = 1
export const QUOTA_CLI_KINDS = ['codex', 'grok', 'agy']
export const API_PROVIDER_KINDS = ['minimax', 'minimax-int', 'deepseek', 'kimi', 'kimi-int', 'openrouter', 'siliconflow', 'siliconflow-int']
export const EXTRA_LOCAL_TOOLS = [
  {kind: 'claude', name: 'Claude Code', type: 'local_usage'},
  {kind: 'gemini', name: 'Gemini CLI', type: 'detected'},
  {kind: 'opencode', name: 'OpenCode', type: 'detected'},
  {kind: 'cursor', name: 'Cursor', type: 'portal'}
]

const PROVIDER_TYPE = {
  codex: 'local_cli', grok: 'local_cli', agy: 'local_cli',
  claude: 'local_usage', gemini: 'detected', opencode: 'detected', cursor: 'portal',
  minimax: 'api', 'minimax-int': 'api', deepseek: 'api', kimi: 'api', 'kimi-int': 'api',
  openrouter: 'api', siliconflow: 'api', 'siliconflow-int': 'api'
}
const ROOT_FIELDS = ['schemaVersion', 'sources']
const ENTRY_FIELDS = ['provider', 'type', 'capabilities', 'credentialMode']
const CAPABILITIES = ['quota', 'usage']

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validCapabilities(type, capabilities) {
  if (!Array.isArray(capabilities) || capabilities.some(v => typeof v !== 'string' || !CAPABILITIES.includes(v))) return false
  if (new Set(capabilities).size !== capabilities.length) return false
  if (type === 'local_cli') return capabilities.length > 0 && capabilities.includes('quota')
  if (type === 'local_usage') return capabilities.length === 1 && capabilities[0] === 'usage'
  if (type === 'api') return capabilities.length === 1 && capabilities[0] === 'quota'
  return capabilities.length === 0
}

function expectedCredentialMode(type) {
  return type === 'local_cli' || type === 'local_usage' ? 'local_reference' : 'none'
}

export function parseIntakeConfig(input) {
  let config = input
  if (typeof input === 'string') {
    if (!input.trim()) throw new Error('invalid')
    try { config = JSON.parse(input) } catch { throw new Error('invalid') }
  }
  if (!isPlainObject(config)) throw new Error('invalid')
  if (Object.keys(config).some(k => !ROOT_FIELDS.includes(k)) || !ROOT_FIELDS.every(k => Object.hasOwn(config, k))) throw new Error('invalid')
  if (config.schemaVersion !== SCHEMA_VERSION) throw new Error('invalid')
  if (!Array.isArray(config.sources) || config.sources.length === 0 || config.sources.length > 20) throw new Error('invalid')

  const sources = []
  const rejected = []
  const seen = new Set()
  config.sources.forEach((entry, index) => {
    const reject = reason => rejected.push({index, reason})
    if (!isPlainObject(entry)) return reject('bad-entry')
    if (Object.keys(entry).some(k => !ENTRY_FIELDS.includes(k))) return reject('unknown-field')
    if (!ENTRY_FIELDS.every(k => Object.hasOwn(entry, k))) return reject('missing-field')
    const {provider, type, capabilities, credentialMode} = entry
    if (typeof provider !== 'string' || !Object.hasOwn(PROVIDER_TYPE, provider)) return reject('unknown-provider')
    if (type !== PROVIDER_TYPE[provider]) return reject('type-mismatch')
    if (!validCapabilities(type, capabilities)) return reject('bad-capabilities')
    if (credentialMode !== expectedCredentialMode(type)) return reject('bad-credential-mode')
    if (seen.has(provider)) return reject('duplicate')
    seen.add(provider)
    sources.push({provider, type, capabilities: [...capabilities], credentialMode})
  })
  return {schemaVersion: SCHEMA_VERSION, sources, rejected}
}

function hasKind(kinds, kind) {
  if (!kinds) return false
  if (typeof kinds.has === 'function') return kinds.has(kind)
  return Array.from(kinds).includes(kind)
}

export function classifyEntry(entry, ctx = {}) {
  const {provider, type} = entry
  if (type === 'api') return {action: 'needs-form', selectable: false}
  if (type === 'portal') return {action: 'portal', selectable: false}
  if (type === 'detected') return {action: 'unsupported', selectable: false}
  if (type === 'local_usage') {
    if (!ctx.mac && !ctx.windows) return {action: 'unsupported', selectable: false}
    if (ctx.claudeUsageOn) return {action: 'already', selectable: false}
    return {action: 'enable-usage', selectable: true}
  }
  if (type === 'local_cli') {
    if (provider === 'grok' && !ctx.mac) return {action: 'unsupported', selectable: false}
    if (hasKind(ctx.connectedKinds, provider)) return {action: 'already', selectable: false}
    if (!hasKind(ctx.detected, provider)) return {action: 'unavailable', selectable: false}
    return {action: 'connect', selectable: true}
  }
  return {action: 'unsupported', selectable: false}
}

export function planIntakeImport(parsed, ctx = {}) {
  const entries = (parsed?.sources || []).map((entry, index) => ({
    index,
    provider: entry.provider,
    type: entry.type,
    capabilities: [...entry.capabilities],
    credentialMode: entry.credentialMode,
    ...classifyEntry(entry, ctx)
  }))
  return {entries, rejected: parsed?.rejected || []}
}

export function batchCandidates({detected = [], connectedKinds = [], skippedTools = new Set(), mac = false, windows = false, claudeUsageOn = false} = {}) {
  const candidates = []
  for (const kind of [...QUOTA_CLI_KINDS, 'claude']) {
    if (!hasKind(detected, kind)) continue
    if (kind === 'grok' && !mac) continue
    if (kind === 'claude' && ((!mac && !windows) || claudeUsageOn)) continue
    if (hasKind(skippedTools, kind)) continue
    if (kind !== 'claude' && hasKind(connectedKinds, kind)) continue
    candidates.push(kind)
  }
  return candidates
}

export function buildIntakeExport({accounts = [], prefs = {}} = {}) {
  const sources = []
  const seen = new Set()
  const push = entry => {
    const key = entry.provider + ':' + entry.type
    if (seen.has(key)) return
    seen.add(key)
    sources.push(entry)
  }
  for (const a of accounts) {
    if (!a || a.sample) continue
    if (QUOTA_CLI_KINDS.includes(a.kind)) push({provider: a.kind, type: 'local_cli', capabilities: ['quota', 'usage'], credentialMode: 'local_reference'})
    else if (API_PROVIDER_KINDS.includes(a.kind)) push({provider: a.kind, type: 'api', capabilities: ['quota'], credentialMode: 'none'})
  }
  if (prefs?.tokens === true && prefs?.claudeLocalTokens === true) {
    push({provider: 'claude', type: 'local_usage', capabilities: ['usage'], credentialMode: 'local_reference'})
  }
  return {schemaVersion: SCHEMA_VERSION, sources}
}

export function buildAgentPrompt(isZh) {
  const providers = 'codex, grok, agy, claude, gemini, opencode, cursor, minimax, minimax-int, deepseek, kimi, kimi-int, openrouter, siliconflow, siliconflow-int'
  const types = 'local_cli（codex/grok/agy 可查询额度）, local_usage（claude 仅本机用量）, detected（gemini/opencode 仅检测）, portal（cursor 官方页）, api（仅标记需在 QuotaPip 内置表单填写密钥）'
  const typesEn = 'local_cli (codex/grok/agy quota), local_usage (claude usage only), detected (gemini/opencode detection only), portal (cursor official page), api (key entered in QuotaPip built-in form only)'
  if (isZh) return [
    '请帮助我将当前电脑上的 AI 工具和 API 使用情况接入 QuotaPip（余量獭）。',
    '请检查本机已经安装并配置的 AI CLI、AI 编程工具、API 服务和模型网关。',
    '请遵守以下要求：',
    '1. 优先使用官方支持的额度查询和用量统计方式。',
    '2. 仅检查必要的配置和计量信息。',
    '3. 不读取或输出我的聊天记录正文。',
    '4. 不输出 API Key、Cookie、Token、密码和其他凭据。',
    '5. 不上传本地文件或敏感数据。',
    '6. 不修改现有模型路由和 AI 工具配置。',
    '7. 不产生付费模型调用。',
    '8. 区分官方剩余额度、本机用量、账户余额和估算费用。',
    '9. 无法查询真实额度时，请明确标记为仅检测或暂不支持，不要说成已授权。',
    '10. 根据下面的 QuotaPip 导入规范生成脱敏配置文件 quotapip-intake.json。',
    `固定 provider 只可使用：${providers}。type 只可使用：${types}。`,
    '每项只能包含 provider、type、capabilities、credentialMode 四个字段。不加 name、别名、密钥、Token、Cookie、URL、host、路径、命令或任何自由文本。',
    'capabilities 只能含 quota/usage：local_cli 必须含 quota；claude 只能是 ["usage"]；api 只能是 ["quota"]；detected/portal 必须是 []。',
    'credentialMode：local_cli/local_usage 用 "local_reference"，其余用 "none"。同一 provider 不要重复。API 项不要写入密钥，标记为 api 后由我在 QuotaPip 内置表单填写。',
    '{"schemaVersion":1,"sources":[{"provider":"codex","type":"local_cli","capabilities":["quota","usage"],"credentialMode":"local_reference"}]}',
    '完成后告诉我发现了哪些服务、哪些可以直接连接、哪些需要我进一步授权、哪些仅检测或暂不支持。'
  ].join('\n')
  return [
    'Help me connect the AI tools and API usage on this computer to QuotaPip.',
    'Check locally installed AI CLIs, coding tools, API services and model gateways.',
    'Rules:',
    '1. Prefer official quota and usage methods.',
    '2. Check only necessary configuration and metering info.',
    '3. Do not read or output chat-record bodies.',
    '4. Never output API keys, cookies, tokens, passwords or other credentials.',
    '5. Do not upload local files or sensitive data.',
    '6. Do not change existing model routing or AI-tool configuration.',
    '7. Make no paid model calls.',
    '8. Distinguish official remaining quota, local usage, account balance and estimated cost.',
    '9. When real quota cannot be queried, mark it detection-only or unsupported — never authorized.',
    '10. Generate a sanitized quotapip-intake.json using the QuotaPip import spec below.',
    `Fixed provider values: ${providers}. Fixed type values: ${typesEn}.`,
    'Each entry may contain only provider, type, capabilities, credentialMode. No name, label, key, token, cookie, URL, host, path, command or free text.',
    'capabilities may contain only quota/usage: local_cli must include quota; claude is exactly ["usage"]; api is exactly ["quota"]; detected/portal is [].',
    'credentialMode: "local_reference" for local_cli/local_usage, otherwise "none". Do not repeat a provider. For api entries write no key; I will enter it in the QuotaPip built-in form.',
    '{"schemaVersion":1,"sources":[{"provider":"codex","type":"local_cli","capabilities":["quota","usage"],"credentialMode":"local_reference"}]}',
    'When done, tell me what you found, what can connect directly, what needs my authorization, and what is detection-only or unsupported.'
  ].join('\n')
}

export async function runBatchConnect(kinds, connectOne) {
  const results = []
  for (const kind of kinds) {
    try {
      await connectOne(kind)
      results.push({kind, ok: true})
    } catch (e) {
      results.push({kind, ok: false, error: String(e?.message ?? e).split(':')[0] || 'invalid'})
    }
  }
  return results
}
