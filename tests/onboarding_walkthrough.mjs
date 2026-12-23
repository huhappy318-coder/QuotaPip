import assert from 'node:assert/strict'
import {readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {chromium} from 'playwright'

const server = createServer(async (req, res) => {
  const file = req.url === '/' ? 'index.html' : req.url.slice(1)
  if (!/^[a-z]+\.(html|css|js)$/.test(file)) { res.writeHead(404).end(); return }
  const mime = {html: 'text/html', css: 'text/css', js: 'text/javascript'}
  const data = await readFile(new URL('../ui/' + file, import.meta.url))
  res.writeHead(200, {'Content-Type': mime[file.split('.')[1]] + '; charset=utf-8'})
  res.end(data)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const url = 'http://127.0.0.1:' + server.address().port
const launch = process.env.QUOTAPIP_CHROME ? {executablePath: process.env.QUOTAPIP_CHROME} : {}

function makeBridge(detectedList, initMode = 'fresh') {
  window.__TAURI__ = {
    event: {listen: async (_n, cb) => { window.signal = p => cb({payload: p}) }},
    core: {invoke: async (cmd, args = {}) => {
      if (cmd === 'desktop_options') return {mac: true, localMeters: false, links: null}
      if (cmd === 'detect') return detectedList
      if (cmd === 'launch_at_login') return false
      if (cmd === 'refresh') {
        if (args.kind === 'codex') return [{pool: 'codex', window: '5h', remaining: 62, reset: Math.floor(Date.now()/1000) + 3600, parts: []}]
        if (args.kind === 'agy') return [{pool: 'Gemini Models', window: 'weekly', remaining: 88, reset: Math.floor(Date.now()/1000) + 86400, parts: []}]
      }
      if (cmd === 'connect') return ['11111111-2222-4333-8444-555555555555', [{pool: 'wallet', window: 'balance', currency: 'CNY', amount: '50.00', parts: []}]]
      return null
    }}
  }
  if (initMode === 'multi') {
    localStorage.setItem('quotapip-settings-1', JSON.stringify({
      accounts: [
        {id: 'codex', kind: 'codex', label: 'Work', hidden: false},
        {id: 'agy', kind: 'agy', label: 'Personal', hidden: false}
      ],
      prefs: {lang: 'system', theme: 'light', interval: 5, mascot: true, private: false, alerts: false, recovery: false, threshold: 20, history: false, pin: 'codex', orb: true, tokens: false, onboarded: true}
    }))
  }
}

async function scenario(browser, locale, name, detected, initMode, fn) {
  const page = await browser.newPage({locale, viewport: {width: 388, height: 594}, reducedMotion: 'reduce'})
  let clicks = 0
  const t0 = Date.now()
  const click = async (sel) => { clicks++; await page.locator(sel).first().click() }
  await page.addInitScript(`(${makeBridge.toString()})(${JSON.stringify(detected)}, ${JSON.stringify(initMode)})`)
  await page.goto(url)
  await fn(page, click)
  const ms = Date.now() - t0
  await page.close()
  return {locale, name, clicks, ms}
}

const results = []
const browser = await chromium.launch(launch)
try {
  for (const locale of ['zh-CN', 'en-US']) {
    results.push(await scenario(browser, locale, '1. Empty device -> explore demo -> exit', [], 'fresh', async (p, c) => {
      await p.locator('[data-do="demo"]').waitFor()
      await c('[data-do="demo"]')
      await p.locator('.hero').waitFor()
      assert.match(await p.locator('#panel').innerText(), /样例|Demo/)
      await c('[data-do="demo-exit"]')
      await p.locator('[data-do="onboard-scan"]').waitFor()
    }))
    results.push(await scenario(browser, locale, '2. Single tool -> scan -> allow -> first reading', ['codex'], 'fresh', async (p, c) => {
      await p.locator('[data-do="onboard-scan"]').waitFor()
      await c('[data-do="onboard-scan"]')
      await p.locator('[data-do="select"][data-id="codex"]').waitFor()
      await c('[data-do="select"][data-id="codex"]')
      await c('#connection button[type="submit"]')
      await p.waitForFunction(() => document.querySelector('#body')?.textContent.includes('62%'))
    }))
    results.push(await scenario(browser, locale, '3. Multi-account -> glance -> switch pin', ['codex', 'agy'], 'multi', async (p, c) => {
      await p.waitForFunction(() => document.querySelectorAll('.quick-row').length >= 2)
      await c('.quick-row:nth-child(2) .quick-pin')
      await p.locator('.quick-row.chosen').waitFor()
    }))
    results.push(await scenario(browser, locale, '4. All declined -> skip onboarding -> manual entry intact', ['codex'], 'fresh', async (p, c) => {
      await p.locator('[data-do="onboard-scan"]').waitFor()
      await c('[data-do="onboard-scan"]')
      await p.locator('[data-do="onboard-skip"]').first().waitFor()
      await c('[data-do="onboard-skip"]')
      await p.locator('[data-do="add"]').first().waitFor()
      assert.equal(await p.locator('[data-do="demo"]').count(), 1)
    }))
  }
} finally {
  await browser.close()
  server.close()
}

const lines = [
  '# A08 · 中英文四种新手脚本自动化走查与计时',
  '',
  '> 说明：以下为 Playwright Chromium 合成桥接环境下的**本机交互点击数与毫秒耗时**，不包含外部登录与网络等待，不等同于真人盲测计时（真人盲测见 `R03-BLIND_TEST_KIT.md`）。',
  '',
  '| 语言 | 场景 | 点击数 | 本机耗时 (ms) | 结果 |',
  '|---|---|---:|---:|---|',
  ...results.map(r => `| ${r.locale} | ${r.name} | ${r.clicks} | ${r.ms} | 通过 |`)
]
const reportPath = new URL('../out/1.0.0-rc.2/A08-onboarding-timing.md', import.meta.url)
await writeFile(reportPath, lines.join('\n') + '\n')
console.log(lines.join('\n'))
