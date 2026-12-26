import assert from 'node:assert/strict'
import {readFile,mkdir} from 'node:fs/promises'
import {chromium,webkit} from 'playwright'

const report=process.env.QUOTAPIP_UI_REPORT
if(report)await mkdir(report,{recursive:true})
const all=['codex','agy','grok','claude','gemini','opencode','cursor']
function mock({tools,windows,seed}){
  if(seed&&!localStorage.length)localStorage.setItem('quotapip-settings-1',JSON.stringify(seed))
  window.reads=[]
  window.remaining=67
  window.errors={agy:'auth'}
  window.tools=tools
  window.__TAURI__={event:{listen:async(_,fn)=>{window.signal=payload=>fn({payload})}},core:{invoke:async(cmd,args={})=>{
    const {kind,kinds,range}=args
    window.reads.push({cmd,kind,kinds,range})
    if(cmd==='orb_update')window.orb=args.display
    if(cmd==='desktop_options')return {mac:!windows,windows,nativeExport:!!seed?.nativeExport}
    if(cmd==='save_export'){
      if(window.errors.save)throw 'download'
      window.exported={filename:args.filename,content:args.content}
    }
    if(cmd==='detect')return window.tools
    if(cmd==='trends_load')return seed?.history||{}
    if(cmd==='launch_at_login')return false
    if(cmd==='refresh'){
      if(window.errors[kind])throw window.errors[kind]
      return [{pool:'general',window:'weekly',remaining:window.remaining,reset:Math.floor(Date.now()/1000)+80000,parts:[]}]
    }
    if(cmd==='token_usage'){
      if(window.errors.tokens)throw 'network'
      return Object.fromEntries(kinds.map(k=>{
        const days=range.slice(1).map((_,i)=>({input:1000+50*i,output:250,cached:20,other:0}))
        const facets=days.map((day,i)=>({...day,tool:k,model:k==='claude'?'Sonnet':'GPT',project:'private-project',day:i,events:3,cacheWrite:k==='claude'?5:null}))
        return [k,{days,facets,partial:false,facet_partial:false,projects:{},last:Math.floor(Date.now()/1000)}]
      }))
    }
  }}}
}
async function run(engine,width,locale){
  const browser=await engine.launch(engine===chromium&&process.env.QUOTAPIP_CHROME?{executablePath:process.env.QUOTAPIP_CHROME}:{})
  const errors=[]
  let page
  async function open(tools=all,windows=false,seed){
    if(page)await page.close()
    page=await browser.newPage({locale,viewport:{width,height:640},reducedMotion:'reduce'})
    // Keep one civil clock while exercising a single provider window. Tests
    // for rollovers and non-matching reset times live in alerts.test.mjs.
    await page.clock.setFixedTime(new Date(2026,11,25,14,15))
    page.setDefaultTimeout(3500)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.origin!=='http://127.0.0.1'){errors.push('unexpected network');return route.abort()}
      const file=url.pathname==='/'?'index.html':url.pathname.slice(1)
      if(!/^[a-z]+\.(html|css|js)$/.test(file))return route.fulfill({status:404})
      const mime={html:'text/html',css:'text/css',js:'text/javascript'}
      await route.fulfill({contentType:mime[file.split('.')[1]]+'; charset=utf-8',body:await readFile(new URL('../ui/'+file,import.meta.url))})
    })
    await page.addInitScript(mock,{tools,windows,seed})
    await page.goto('http://127.0.0.1/')
    await page.waitForFunction(()=>window.reads.some(r=>r.cmd==='detect'))
  }
  const q=sel=>page.locator(sel)
  const click=(key,id)=>q('[data-do="'+key+'"]'+(id?'[data-id="'+id+'"]':'')).first().click()
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('quotapip-settings-1')))
  const reads=cmd=>page.evaluate(c=>window.reads.filter(r=>r.cmd===c),cmd)
  const capture=async label=>{
    assert.deepEqual(errors,[])
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('#body,header,nav')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.tagName,e.scrollWidth-e.clientWidth])),[],label)
    if(!report)return
    await page.waitForFunction(()=>!document.querySelector('#feedback.show'),undefined,{timeout:5500})
    await page.evaluate(()=>{
      document.querySelector('#panel').style.height='calc(100vh - 16px)'
      const note=document.createElement('small')
      note.id='fixture-label'
      note.textContent='模拟数据 · DEMO'
      note.style='position:fixed;inset:auto 0 0;text-align:center;font-size:10px;line-height:16px;background:#062e36;color:white;z-index:10'
      document.body.append(note)
    })
    await page.screenshot({path:report+'/'+engine.name()+'-'+label+'.png',animations:'disabled'})
    await page.locator('#fixture-label').evaluate(el=>{
      el.remove()
      document.querySelector('#panel').style.removeProperty('height')
    })
  }
  try{
    await open()
    const detected=await q('.discovery-list span').allTextContents()
    assert.equal(detected.length,3)
    assert.match(detected[0],/Codex.*SuperGrok.*Antigravity/)
    assert.equal(detected[1],'Claude Code')
    assert.match(detected[2],/Gemini CLI.*OpenCode.*Cursor/)
    await capture('01-welcome')
    await click('onboard-scan')
    await capture('02-discovery')
    assert.equal((await reads('refresh')).length,0)
    assert.equal((await reads('token_usage')).length,0)
    await click('onboard-skip-tool','grok')
    if(await q('[data-batch=claude]').isChecked())await q('[data-batch=claude]').uncheck()
    await click('onboard-connect-selected')
    await page.waitForFunction(()=>window.reads.some(r=>r.kind==='agy'))
    assert.deepEqual((await saved()).accounts.map(a=>a.kind),['codex'],'Only a verified quota lookup can add an account')
    assert.equal((await reads('refresh')).some(r=>r.kind==='grok'),false)
    assert.equal((await reads('token_usage')).length,0)
    await capture('03-connected')
    await page.evaluate(()=>{window.errors={}})
    await click('onboard-retry','agy')
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('quotapip-settings-1')).accounts.length===2)
    await click('go','home')
    await capture('05-normal')
    assert.match(await q('.target-link').innerText(),/64%/)
    await q('.target-link').click()
    assert.equal(await q('.targets .target-item').count(),2)
    assert.equal(await q('.targets .target-item:visible').count(),1)
    await q('.other-targets summary').click()
    assert.equal(await q('.targets .target-item:visible').count(),2)
    await capture('15-targets')
    await click('toggle-private')
    assert.equal(await q('.targets').count(),0)
    assert.equal(await page.evaluate(()=>window.orb.low),false)
    await click('toggle-private')
    await click('go','home')
    for(const [percent,label] of [[12,'06-low'],[0,'07-empty'],[67,'reset']]){
      await page.evaluate(v=>{window.remaining=v},percent)
      await click('refresh')
      await page.waitForFunction(v=>document.querySelector('.hero')?.textContent.includes(v+'%'),percent)
      assert.equal(await page.evaluate(()=>window.orb.low),percent<=20)
      if(!percent)assert.equal(await q('.target-link').count(),0)
      if(percent!==67)await capture(label)
      assert.ok((await q('.hero .meter').boundingBox()).height<=8,'Quota progress bar stays compact at zero')
    }
    await click('detail','codex')
    await capture('08-detail')
    await click('back')
    await click('add')
    await capture('04-agent')
    const jsonFile=(sources)=>({name:'setup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({schemaVersion:1,sources}))})
    const cli=provider=>({provider,type:'local_cli',capabilities:['quota'],credentialMode:'local_reference'})
    const claude={provider:'claude',type:'local_usage',capabilities:['usage'],credentialMode:'local_reference'}
    const api={provider:'deepseek',type:'api',capabilities:['quota'],credentialMode:'none'}
    const send=async sources=>q('[data-do=intake-file]').setInputFiles(jsonFile(sources))
    const before=(await reads('refresh')).length
    await send([cli('codex'),cli('grok'),claude,api,{...api,command:'SENSITIVE_FIXTURE'}])
    await q('[data-do=intake-apply]').waitFor()
    assert.equal(await q('[data-intake]').count(),2)
    assert.equal(await q('[data-intake="2"]').isChecked(),false)
    assert.equal((await reads('refresh')).length,before)
    assert.doesNotMatch(await q('#body').innerText(),/SENSITIVE_FIXTURE/)
    await q('[data-intake="1"]').uncheck()
    assert.ok(await q('[data-do=intake-apply]').isDisabled())
    await click('intake-cancel')
    assert.equal(await q('[data-intake]').count(),0)
    await send([claude])
    await q('[data-intake="0"]').check()
    await click('intake-apply')
    await page.waitForFunction(()=>window.reads.some(r=>r.cmd==='token_usage'&&r.kinds?.length))
    assert.deepEqual((await reads('token_usage')).at(-1).kinds,['claude'])
    assert.equal((await reads('refresh')).length,before)
    assert.doesNotMatch(JSON.stringify(await saved()),/SENSITIVE_FIXTURE/)
    await click('intake-cancel')
    await click('back')
    await click('go','settings')
    await q('[data-pref=authAlert]').check()
    await click('privacy')
    await capture('11-privacy')
    await q('[data-pref=tokens]').uncheck()
    assert.deepEqual((await reads('token_usage')).at(-1).kinds,[])
    await click('go','home')
    await click('refresh')
    assert.deepEqual((await reads('token_usage')).at(-1).kinds,[])
    await page.evaluate(()=>{window.errors={codex:'auth'}})
    await click('refresh')
    await page.waitForFunction(()=>document.querySelector('.hero')?.innerText.includes('—'))
    await click('detail','codex')
    assert.match(await q('#body').innerText(),/67%/,'Keep the last known reading when authorization expires')
    assert.equal((await reads('notify')).length,1)
    await click('retry')
    assert.equal((await reads('notify')).length,1)
    await open([])
    assert.equal(await q('.discovery-list').count(),0)
    await click('onboard-scan')
    assert.equal(await q('[data-do=onboard-connect-selected]').count(),0)
    await click('onboard-skip')
    assert.equal((await saved()).prefs.onboarded,true)
    await open(['codex'],true)
    await click('onboard-scan')
    assert.equal(await q('[data-batch]').count(),1)
    await click('onboard-connect-selected')
    await q('[data-do=go][data-id=home]').waitFor()
    await click('go','home')
    await click('go','settings')
    await q('[data-pref=tokens]').check()
    assert.deepEqual((await reads('token_usage')).at(-1).kinds,['codex'])

    await click('go','history')
    await q('.stat-total').waitFor()
    await capture('09-stats')
    await q('[data-stat=period]').selectOption('thirty')
    assert.equal(await q('.daily-chart button').count(),30)
    await click('stats-filters')
    await q('[data-stat=model]').selectOption('GPT')
    await q('[data-stat=project]').selectOption('private-project')
    await click('stats-export','json')
    const result=JSON.parse(await q('.csv-preview pre').innerText())
    assert.doesNotMatch(JSON.stringify(result),/private-project|codex|GPT/)
    assert.equal(result.days.length,30)
    assert.equal(result.events,90)
    await click('stats-cancel')
    await click('stats-export','week')
    await q('[data-do=stats-download]').waitFor()
    await click('stats-cancel')
    await click('stats-export','csv')
    const downloadPromise=page.waitForEvent('download')
    await click('stats-download')
    const download=await downloadPromise
    assert.match(download.suggestedFilename(),/\.csv$/)
    const csv=await readFile(await download.path(),'utf8')
    assert.equal(csv.split('\n').length,31)
    assert.doesNotMatch(csv,/private-project|codex|GPT/)
    await click('stats-export','month')
    await click('toggle-private')
    assert.equal(await q('.csv-preview').count(),0)
    assert.doesNotMatch(await q('#body').innerText(),/private-project|GPT/)
    assert.deepEqual((await reads('token_usage')).at(-1).kinds,[])
    await click('toggle-private')
    await q('.stat-total').waitFor()
    await q('[data-stat=period]').selectOption('custom')
    await q('[data-stat=start]').fill('2021-01-01')
    assert.equal(await q('.stat-total').count(),0)
    await q('[data-stat=period]').selectOption('seven')
    await click('go','plan')
    await click('budget-add')
    await q('[name=budget-name]').fill('Studio')
    await click('budget-pick-source','manual')
    assert.equal(await q('[name=budget-name]').inputValue(),'Studio')
    await q('[name=budget-limit]').fill('500')
    await q('[name=budget-reserve]').fill('10')
    await q('[name=budget-manual]').fill('268')
    await q('[name=budget-threshold]').fill('8xx')
    await click('budget-save')
    assert.equal(await q('[name=budget-limit]').inputValue(),'500')
    await q('[name=budget-threshold]').fill('80')
    await q('[name=budget-active]').uncheck()
    await click('budget-save')
    await q('.bdg-card').waitFor()
    assert.equal((await saved()).prefs.budgets[0].active,false)
    assert.match(await q('.bdg-card').innerText(),/232\.00/)
    await click('budget-toggle')
    assert.equal((await saved()).prefs.budgets[0].active,true)
    await q('#body').evaluate(el=>el.scrollTop=0)
    await capture('10-plan')
    await click('budget-edit')
    await q('[name=budget-manual]').fill('520')
    await click('budget-save')
    assert.match(await q('.bdg-over').innerText(),/20\.00/)
    await click('budget-add')
    await click('budget-pick-source','price')
    await q('[name=budget-limit]').fill('1000')
    await q('[name=budget-price]').fill('5')
    await q('[name=budget-model]').selectOption('GPT')
    await q('[name=budget-project]').fill('private-project')
    await click('budget-save')
    assert.equal((await saved()).prefs.budgets[1].source,'price')
    await click('toggle-private')
    assert.doesNotMatch(await q('#body').innerText(),/Studio|520|private-project/)
    await click('toggle-private')
    await click('go','settings')
    await q('[data-pref=theme]').selectOption('dark')
    await q('[data-pref=budgetAlert]').check()
    await q('[data-pref=exhaustion]').check()
    await click('go','plan')
    await q('#body').evaluate(el=>el.scrollTop=0)
    await capture('12-dark')
    await click('budget-edit')
    await q('[name=budget-manual]').fill('524')
    await click('budget-save')
    assert.equal((await reads('notify')).length,1)
    await click('go','home')
    await page.evaluate(()=>{window.remaining=0})
    await click('refresh')
    await page.waitForFunction(()=>window.reads.filter(x=>x.cmd==='notify').length===2)
    await click('refresh')
    assert.equal((await reads('notify')).length,2)
    await click('go','settings')
    const importSettings={accounts:[],prefs:{theme:'light',tokens:false,private:true}}
    await q('[data-do=import-config-file]').setInputFiles({name:'style.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(importSettings))})
    await q('[data-do=apply-config]').waitFor()
    assert.equal((await saved()).prefs.theme,'dark')
    await click('apply-config')
    assert.equal((await saved()).prefs.theme,'light')
    assert.equal((await saved()).prefs.tokens,true)
    assert.equal((await saved()).prefs.private,false)
    assert.equal((await saved()).accounts.length,1)
    await page.reload()
    await click('go','plan')
    await page.waitForFunction(()=>document.querySelectorAll('.bdg-card').length===2)
    assert.match(await q('.bdg-card').first().innerText(),/Studio/)

    const at=Math.floor(+new Date(2026,11,25,14,15)/1000)
    const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
    const credit=locale==='zh-CN'?'冬日赠额':'Winter credits'
    await open([],false,{accounts:[{kind:'grant',id,label:credit,grant:{currency:'USD',amount:'32.00',initial:'50.00',at,expires:at+86400,received:'2026-12-01',source:'Studio',cash:false}}],prefs:{onboarded:true}})
    await click('go','home')
    assert.ok((await q('.hero').innerText()).includes(credit))
    assert.ok(await q('.hero .otter').count())
    assert.equal((await reads('refresh')).length,0)
    await capture('13-grant')
    const points=Array.from({length:6},(_,i)=>({at:at-(6-i)*900,values:[{key:'general/weekly/',remaining:97-i*5,reset:at+80000}]}))
    await open([],false,{accounts:[{kind:'minimax',id,label:'Studio'}],prefs:{history:true,onboarded:true},history:{[id]:points}})
    await page.waitForFunction(()=>window.reads.some(r=>r.cmd==='refresh'))
    await click('go','home')
    await click('go','plan')
    await q('.pace-warn-item').waitFor()
    assert.match(await q('.pace-item').innerText(),/67%/)
    await capture('14-forecast')
    await click('toggle-private')
    assert.equal(await q('.pace-item').count(),0)
    assert.doesNotMatch(await q('#body').innerText(),/Studio|67%/)

    await open(['codex'],false,{accounts:[{id:'codex',kind:'codex',label:'Hidden label'}],prefs:{onboarded:true,tokens:true},nativeExport:true})
    await click('go','home')
    await click('add')
    await click('intake-export')
    assert.equal((await reads('save_export')).length,1)
    const file=await page.evaluate(()=>window.exported)
    assert.equal(file.filename,'quotapip-intake.json')
    assert.equal(JSON.parse(file.content).sources[0].provider,'codex')
    assert.doesNotMatch(file.content,/Hidden label/)
    await click('back')
    await click('go','history')
    await q('.stat-total').waitFor()
    await click('stats-export','json')
    await page.evaluate(()=>{window.errors.save=true})
    await click('stats-download')
    await page.waitForFunction(()=>/下载文件夹|Downloads folder/.test(document.querySelector('#feedback').innerText))
    assert.equal(await q('.csv-preview').count(),1)
    assert.equal(await page.evaluate(()=>window.exported.filename),'quotapip-intake.json')
    await page.evaluate(()=>{window.errors.save=false})
    await click('stats-download')
    await q('.csv-preview').waitFor({state:'detached'})
    assert.equal((await reads('save_export')).length,3)
    assert.equal(await page.evaluate(()=>JSON.parse(window.exported.content).days.length),7)
    assert.doesNotMatch(await page.evaluate(()=>window.exported.content),/Hidden label|private-project|codex|GPT/)

    assert.deepEqual(errors,[])
    console.log('PASS',engine.name(),locale,width,'discovery, consent, batch, retry, agent intake, revocation, stale readings, stats, export, alerts, budgets, restart, appearance, privacy, expiring credits, forecast, native export failure and retry')
  }catch(e){
    console.error(errors)
    throw e
  }finally{await browser.close()}
}
await run(chromium,336,'en-US')
await run(webkit,388,'zh-CN')
