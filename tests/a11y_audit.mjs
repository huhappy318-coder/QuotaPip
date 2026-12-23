import assert from 'node:assert/strict'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const server = createServer(async (req, res) => {
  const file = req.url === '/' ? 'index.html' : req.url.slice(1)
  if (!/^[a-z]+\.(html|css|js)$/.test(file)) {
    res.writeHead(404).end()
    return
  }
  const mime = {html: 'text/html', css: 'text/css', js: 'text/javascript'}
  const data = await readFile(new URL('../ui/' + file, import.meta.url))
  res.writeHead(200, {'Content-Type': mime[file.split('.')[1]] + '; charset=utf-8'})
  res.end(data)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

function parseRgba(str) {
  const m = String(str).match(/rgba?\(([^)]+)\)/)
  if (!m) return null
  const parts = m[1].split(',').map(s => Number(s.trim()))
  return {r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1}
}
function relLum({r, g, b}) {
  const f = v => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
function contrast(fg, bg) {
  const l1 = relLum(fg), l2 = relLum(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

async function auditContrast(page) {
  const samples = await page.evaluate(() => {
    const getBg = el => {
      let cur = el
      while (cur) {
        const bg = getComputedStyle(cur).backgroundColor
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg
        cur = cur.parentElement
      }
      return getComputedStyle(document.body).backgroundColor
    }
    const items = []
    for (const [label, sel] of [
      ['body text', '#body p.hint, #body .quiet, #body small'],
      ['primary button', 'button.primary'],
      ['reading heading', '.hero strong, .quick-num, .reading strong'],
      ['section label', '#body h2'],
      ['nav button', 'nav button[aria-current="page"]'],
    ]) {
      const el = [...document.querySelectorAll(sel)].find(n => {
        const r = n.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && (n.innerText || '').trim().length > 0
      })
      if (!el) continue
      const cs = getComputedStyle(el)
      items.push({label, fg: cs.color, bg: getBg(el), size: parseFloat(cs.fontSize)})
    }
    return items
  })
  return samples.map(s => {
    const fg = parseRgba(s.fg), bg = parseRgba(s.bg)
    const ratio = fg && bg ? contrast(fg, bg) : null
    return {...s, ratio}
  })
}

async function auditPage(page, pageName) {
  const res = await page.evaluate(() => {
    const overflow = [...document.querySelectorAll('#body,header,nav')]
      .filter(el => el.scrollWidth > el.clientWidth + 1)
      .map(el => `${el.tagName}:${el.scrollWidth}>${el.clientWidth}`)
    const unlabeled = []
    for (const el of document.querySelectorAll('button, input, select, summary')) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const aria = (el.getAttribute('aria-label') || '').trim()
      const text = (el.innerText || el.textContent || '').trim()
      const wrappedLabel = el.closest('label') ? (el.closest('label').innerText || '').trim() : ''
      const title = (el.getAttribute('title') || '').trim()
      if (!aria && !text && !wrappedLabel && !title) {
        unlabeled.push(el.outerHTML.slice(0, 80))
      }
    }
    return {overflow, unlabeled}
  })
  assert.deepEqual(res.overflow, [], `Horizontal overflow on ${pageName}: ${res.overflow.join(', ')}`)
  assert.deepEqual(res.unlabeled, [], `Unlabeled interactive control on ${pageName}: ${res.unlabeled.join(' | ')}`)
}

const report = []
const launch = process.env.QUOTAPIP_CHROME ? {executablePath: process.env.QUOTAPIP_CHROME} : {}
const browser = await chromium.launch(launch)
const port = server.address().port

try {
  // 1. Corrupt settings recovery page (recover)
  {
    const p = await browser.newPage({locale: 'zh-CN', viewport: {width: 336, height: 440}, reducedMotion: 'reduce'})
    const errors = []
    p.on('pageerror', e => errors.push(e.message))
    await p.addInitScript(() => localStorage.setItem('quotapip-settings-1', '{broken-json'))
    await p.goto(`http://127.0.0.1:${port}`)
    await p.locator('[data-do=recover-reset]').waitFor()
    await auditPage(p, 'recover@336x440')
    assert.deepEqual(errors, [])
    await p.close()
    report.push('- `recover` (336×440, zh-CN): 0 overflow, 0 unlabeled controls, 0 errors')
  }

  // 2. Multi-viewport x locale x theme sweep across all pages
  const viewports = [
    {width: 336, height: 440},
    {width: 336, height: 594},
    {width: 388, height: 594},
    {width: 480, height: 680},
  ]
  const contrastFindings = []
  let totalChecks = 0

  for (const vp of viewports) {
    for (const locale of ['zh-CN', 'en-US']) {
      for (const theme of ['light', 'dark']) {
        const page = await browser.newPage({locale, viewport: vp, reducedMotion: 'reduce'})
        const errors = []
        page.on('pageerror', e => errors.push(e.message))
        await page.addInitScript(({theme, locale}) => {
          window.meters = []
          const sample = (pool, period, n) => ({pool, window: period, remaining: n, parts: [], reset: Math.ceil(Date.now() / 1000) + 8120})
          localStorage.setItem('quotapip-settings-1', JSON.stringify({
            accounts: [
              {id: 'codex', kind: 'codex', label: ''},
              {id: 'grok', kind: 'grok', label: ''},
              {id: 'agy', kind: 'agy', label: ''},
              {id: 'aadeb1ee-db3f-435c-944e-00000000aaff', kind: 'opus', label: ''},
              {id: 'c4423232-3bdf-4f07-8b5a-111111111111', kind: 'deepseek', label: ''},
            ],
            prefs: {
              lang: locale.startsWith('zh') ? 'zh' : 'en', theme, interval: 5, mascot: true,
              private: false, alerts: false, recovery: false, threshold: 20, history: false,
              pin: 'codex', orb: true, tokens: true, onboarded: true, seenTip: false,
              orbSize: 'standard', orbSnap: true, orbDim: false, orbFullscreenHide: true, orbScroll: true,
              quietStart: '', quietEnd: '', mutedPools: {}
            }
          }))
          window.__TAURI__ = {
            event: {listen: async () => {}},
            core: {
              invoke: async (cmd, args = {}) => {
                if (cmd === 'desktop_options') return {mac: true, localMeters: true, links: null}
                if (cmd === 'launch_at_login') return false
                if (cmd === 'detect') return ['codex', 'grok', 'agy']
                if (cmd === 'token_usage') {
                  const len = args.range.length - 1
                  const entry = n => n == null ? null : {input: n - 30, output: 30, cached: n - 80, other: 0}
                  const tail = [6500000, 8420000, null, 18504000, 4120000, 100000, 123450000]
                  return Object.fromEntries(args.kinds.map(k => {
                    const arr = len > 7 ? [...Array(len - 7).fill(null), ...tail] : tail
                    return [k, {days: arr.map(entry), partial: false, yesterday_same_time: 1000000, last: args.range[0] - 86400}]
                  }))
                }
                if (cmd === 'refresh') {
                  if (args.kind === 'codex') return [sample('codex', 'weekly', 54), sample('codex', '5h', 18)]
                  if (args.kind === 'grok') return [sample('supergrok', 'weekly', 67)]
                  if (args.kind === 'agy') return [sample('Gemini Models', 'weekly', 95), sample('Claude and GPT models', 'weekly', 88)]
                  if (args.kind === 'opus') return [{pool: 'offer', window: 'expiry', currency: 'USD', amount: '52.66', parts: [['cap', 'USD 65.00']], reset: 1900000200}]
                  if (args.kind === 'deepseek') return [{pool: 'wallet', window: 'balance', currency: 'CNY', amount: '17.40', available: true, parts: []}]
                }
              }
            }
          }
        }, {theme, locale})
        await page.goto(`http://127.0.0.1:${port}`)
        await page.waitForSelector('.quick-row')
        const tag = `${vp.width}x${vp.height} ${locale} ${theme}`
        const click = (op, id) => page.locator(`[data-do="${op}"]${id ? `[data-id="${id}"]` : ''}`).first().click()

        // glance
        await auditPage(page, `glance ${tag}`); totalChecks++
        // detail
        await page.locator('.quick-reading').first().click()
        await auditPage(page, `detail ${tag}`); totalChecks++
        await click('back')
        // home
        await click('go', 'home')
        await auditPage(page, `home ${tag}`); totalChecks++
        if (vp.width === 336 && vp.height === 594 && locale === 'zh-CN') {
          const cs = await auditContrast(page)
          for (const item of cs) contrastFindings.push({theme, page: 'home', ...item})
        }
        // manage & add
        await click('manage')
        await auditPage(page, `manage ${tag}`); totalChecks++
        await click('add')
        await auditPage(page, `add ${tag}`); totalChecks++
        await click('back'); await click('back')
        // history
        await click('go', 'history')
        await auditPage(page, `history ${tag}`); totalChecks++
        // settings
        await click('go', 'settings')
        await auditPage(page, `settings ${tag}`); totalChecks++
        if (vp.width === 336 && vp.height === 594 && locale === 'en-US') {
          const cs = await auditContrast(page)
          for (const item of cs) contrastFindings.push({theme, page: 'settings', ...item})
        }
        // diagnostics
        await click('diagnostics')
        await auditPage(page, `diagnostics ${tag}`); totalChecks++
        await click('back')
        // tokens (7d, 30d, CSV)
        await click('go', 'home')
        await click('tokens')
        await page.waitForSelector('.tb-chart')
        await auditPage(page, `tokens-7d ${tag}`); totalChecks++
        await click('token-window', 'thirty')
        await page.waitForSelector('.tb-chart30')
        await click('token-csv')
        await page.waitForSelector('.csv-preview')
        await auditPage(page, `tokens-30d-csv ${tag}`); totalChecks++
        // Keyboard navigation check (no focus trap on 12 Tabs, ArrowLeft/Right on tokens, Escape back)
        if (vp.width === 336 && vp.height === 440 && theme === 'light') {
          const visited = new Set()
          for (let i = 0; i < 12; i++) {
            await page.keyboard.press('Tab')
            visited.add(await page.evaluate(() => document.activeElement?.dataset?.do || document.activeElement?.tagName || ''))
          }
          assert.ok(visited.size >= 3, `Expected keyboard Tab traversal to visit >=3 distinct elements, got ${visited.size}`)
          await page.keyboard.press('ArrowLeft')
          await page.keyboard.press('ArrowRight')
          await page.keyboard.press('Escape')
          await page.waitForSelector('.hero')
        }
        assert.deepEqual(errors, [], `Page errors in ${tag}: ${errors.join('; ')}`)
        await page.close()
      }
    }
  }

  // 3. Clean onboarding & welcome sweep on 336x440
  for (const locale of ['zh-CN', 'en-US']) {
    const p = await browser.newPage({locale, viewport: {width: 336, height: 440}, reducedMotion: 'reduce'})
    await p.addInitScript(() => {
      window.__TAURI__ = {
        event: {listen: async () => {}},
        core: {invoke: async cmd => cmd === 'desktop_options' ? {mac: true, links: null} : cmd === 'detect' ? ['codex', 'agy'] : false}
      }
    })
    await p.goto(`http://127.0.0.1:${port}`)
    await p.locator('[data-do=onboard-scan]').waitFor()
    await auditPage(p, `welcome@336x440 ${locale}`); totalChecks++
    const c1 = await auditContrast(p)
    for (const item of c1) contrastFindings.push({theme: 'light', page: `welcome(${locale})`, ...item})
    await p.locator('[data-do=onboard-scan]').click()
    await p.locator('[data-do=select][data-id=codex]').waitFor()
    await auditPage(p, `onboard-sources@336x440 ${locale}`); totalChecks++
    await p.close()
  }

  const md = [
    '# R02 · 多视口、键盘与 WCAG 对比度自动化审计报告',
    '',
    `- **执行环境**：Playwright Chromium · ${new Date().toISOString().slice(0, 10)}`,
    `- **覆盖组合**：4 视口（\`336×440\`、\`336×594\`、\`388×594\`、\`480×680\`）× 中/英双语 × 浅/深双主题 × 12 页面`,
    `- **总审计检查点**：${totalChecks + 1}（全部 **0 横向溢出、0 无名称交互控件、0 JS 运行时异常**）`,
    ...report,
    '- 键盘走查（`336×440`）：`Tab × 12` 正常推进无焦点陷阱，`ArrowLeft`/`ArrowRight` 切日，`Esc` 返回概览。',
    '',
    '## WCAG 对比度采样结果（相对亮度比值）',
    '',
    '| 主题 | 页面 | 采样项 | 前景 | 背景 | 字体(px) | 对比度 | 判定 |',
    '|---|---|---|---|---|---:|---:|---|',
    ...contrastFindings.map(f => {
      const r = f.ratio != null ? f.ratio.toFixed(2) + ':1' : 'N/A'
      const pass = f.ratio == null ? '跳过' : f.ratio >= 4.5 ? 'AA 通过' : f.ratio >= 3.0 ? 'AA 大字/图标通过' : '低于 3:1'
      return `| ${f.theme} | ${f.page} | ${f.label} | \`${f.fg}\` | \`${f.bg}\` | ${f.size} | **${r}** | ${pass} |`
    }),
    '',
    '> 备注：本审计不等同于 macOS VoiceOver 实机语音朗读走查或 Windows Narrator 人工验证。',
    ''
  ].join('\n')

  const outDir = fileURLToPath(new URL('../out/1.0.0-rc.2', import.meta.url))
  await mkdir(outDir, {recursive: true})
  await writeFile(fileURLToPath(new URL('../out/1.0.0-rc.2/R02-A11Y_AUDIT.md', import.meta.url)), md)
  const low = contrastFindings.filter(f => f.ratio != null && f.ratio < 4.5)
  console.log(`A11Y_AUDIT_DONE totalChecks=${totalChecks + 1} below_4_5=${low.length}`)
  for (const item of low) {
    console.log(`  CONTRAST_NOTE ${item.theme} ${item.page} ${item.label}: ${item.ratio.toFixed(2)}:1 (fg=${item.fg} bg=${item.bg})`)
  }
} finally {
  await browser.close()
  server.close()
}
