import test from 'node:test'
import assert from 'node:assert/strict'
import {parseIntakeConfig,classifyEntry,planIntakeImport,batchCandidates,buildIntakeExport,buildAgentPrompt,runBatchConnect,QUOTA_CLI_KINDS,EXTRA_LOCAL_TOOLS} from '../ui/intake.js'
import {defaults} from '../ui/model.js'
import {language} from '../ui/labels.js'

test.before(()=>{globalThis.document={documentElement:{}}})
test.after(()=>{delete globalThis.document})

const entry=(provider,type,capabilities,credentialMode)=>({provider,type,capabilities,credentialMode})
const valid={
  codex:entry('codex','local_cli',['quota','usage'],'local_reference'),
  grok:entry('grok','local_cli',['quota'],'local_reference'),
  agy:entry('agy','local_cli',['quota','usage'],'local_reference'),
  claude:entry('claude','local_usage',['usage'],'local_reference'),
  gemini:entry('gemini','detected',[],'none'),
  opencode:entry('opencode','detected',[],'none'),
  cursor:entry('cursor','portal',[],'none'),
  deepseek:entry('deepseek','api',['quota'],'none')
}
const cfg=sources=>({schemaVersion:1,sources})

test('only codex, grok and agy are quota-queryable local tools; extra four are classified distinctly',()=>{
  assert.deepEqual(QUOTA_CLI_KINDS,['codex','grok','agy'])
  assert.deepEqual(EXTRA_LOCAL_TOOLS.map(x=>x.kind),['claude','gemini','opencode','cursor'])
  assert.deepEqual(EXTRA_LOCAL_TOOLS.map(x=>x.type),['local_usage','detected','detected','portal'])
})

test('valid sanitized entries are accepted for every fixed type',()=>{
  const parsed=parseIntakeConfig(JSON.stringify(cfg(Object.values(valid))))
  assert.deepEqual(parsed.rejected,[])
  assert.deepEqual(parsed.sources,Object.values(valid))
  const parsedObj=parseIntakeConfig(cfg([valid.codex]))
  assert.equal(parsedObj.sources.length,1)
})

test('structurally invalid configs throw',()=>{
  for(const bad of ['', '   ', 'not json', '[]', '{}', '{"schemaVersion":1}', '{"sources":[]}',
    JSON.stringify({schemaVersion:2,sources:[valid.codex]}),
    JSON.stringify({schemaVersion:1,sources:[]}),
    JSON.stringify({schemaVersion:1,sources:'codex'}),
    JSON.stringify({schemaVersion:1,sources:[valid.codex],name:'extra'}),
    JSON.stringify(cfg(Array(21).fill(valid.codex))),
    JSON.stringify(cfg([null])) .slice(0,0)+'42']){
    assert.throws(()=>parseIntakeConfig(bad),/invalid/,String(bad).slice(0,40))
  }
  assert.throws(()=>parseIntakeConfig(null),/invalid/)
  assert.throws(()=>parseIntakeConfig(cfg([valid.codex]).sources),/invalid/)
})

test('credentials, free text, paths, URLs and unknown fields are rejected per entry',()=>{
  const bads=[
    {...valid.codex,name:'My Codex'},
    {...valid.deepseek,apiKey:'sk-secret'},
    {...valid.deepseek,secret:'sk-secret'},
    {...valid.codex,url:'https://example.com'},
    {...valid.codex,host:'example.com'},
    {...valid.codex,path:'/home/user/.codex'},
    {...valid.codex,command:'rm -rf /'},
    {...valid.codex,label:'Work'},
    {...valid.codex,token:'abc'},
    {...valid.codex,cookie:'abc'}
  ]
  const parsed=parseIntakeConfig(cfg([valid.codex,...bads]))
  assert.deepEqual(parsed.sources,[valid.codex])
  assert.equal(parsed.rejected.length,bads.length)
  assert.ok(parsed.rejected.every(r=>r.reason==='unknown-field'))
})

test('unknown provider, type mismatch, bad capabilities, bad credential mode, missing and duplicate reasons',()=>{
  const cases=[
    [entry('chatgpt','local_cli',['quota'],'local_reference'),'unknown-provider'],
    [entry('codex','api',['quota'],'none'),'type-mismatch'],
    [entry('cursor','local_cli',['quota'],'local_reference'),'type-mismatch'],
    [entry('codex','local_cli',['usage'],'local_reference'),'bad-capabilities'],
    [entry('codex','local_cli',['quota','quota'],'local_reference'),'bad-capabilities'],
    [entry('codex','local_cli',['quota','shell'],'local_reference'),'bad-capabilities'],
    [entry('codex','local_cli','quota','local_reference'),'bad-capabilities'],
    [entry('claude','local_usage',['quota'],'local_reference'),'bad-capabilities'],
    [entry('claude','local_usage',['usage','quota'],'local_reference'),'bad-capabilities'],
    [entry('deepseek','api',['usage'],'none'),'bad-capabilities'],
    [entry('deepseek','api',[],'none'),'bad-capabilities'],
    [entry('gemini','detected',['quota'],'none'),'bad-capabilities'],
    [entry('cursor','portal',['usage'],'none'),'bad-capabilities'],
    [entry('codex','local_cli',['quota'],'none'),'bad-credential-mode'],
    [entry('claude','local_usage',['usage'],'none'),'bad-credential-mode'],
    [entry('deepseek','api',['quota'],'local_reference'),'bad-credential-mode'],
    [{provider:'codex',type:'local_cli',capabilities:['quota']},'missing-field'],
    ['codex','bad-entry'],
    [null,'bad-entry'],
    [[],'bad-entry']
  ]
  for(const [e,reason] of cases){
    const parsed=parseIntakeConfig(cfg([e]))
    assert.deepEqual(parsed.sources,[])
    assert.deepEqual(parsed.rejected,[{index:0,reason}],JSON.stringify(e))
  }
  const dup=parseIntakeConfig(cfg([valid.codex,valid.codex]))
  assert.deepEqual(dup.sources,[valid.codex])
  assert.deepEqual(dup.rejected,[{index:1,reason:'duplicate'}])
})

test('classifyEntry distinguishes connect, already, unavailable, usage opt-in and unsupported',()=>{
  const ctx={connectedKinds:new Set(['agy']),detected:['codex','grok','claude','gemini'],mac:true,claudeUsageOn:false}
  assert.deepEqual(classifyEntry(valid.codex,ctx),{action:'connect',selectable:true})
  assert.deepEqual(classifyEntry(valid.agy,ctx),{action:'already',selectable:false})
  assert.deepEqual(classifyEntry({...valid.grok},ctx),{action:'connect',selectable:true})
  assert.deepEqual(classifyEntry(valid.claude,ctx),{action:'enable-usage',selectable:true})
  assert.deepEqual(classifyEntry(valid.claude,{...ctx,claudeUsageOn:true}),{action:'already',selectable:false})
  assert.deepEqual(classifyEntry(valid.claude,{...ctx,mac:false}),{action:'unsupported',selectable:false})
  assert.deepEqual(classifyEntry(valid.grok,{...ctx,mac:false}),{action:'unsupported',selectable:false})
  assert.deepEqual(classifyEntry(valid.codex,{...ctx,detected:[]}),{action:'unavailable',selectable:false})
  assert.deepEqual(classifyEntry(valid.deepseek,ctx),{action:'needs-form',selectable:false})
  assert.deepEqual(classifyEntry(valid.cursor,ctx),{action:'portal',selectable:false})
  assert.deepEqual(classifyEntry(valid.gemini,ctx),{action:'unsupported',selectable:false})
  assert.deepEqual(classifyEntry(valid.opencode,ctx),{action:'unsupported',selectable:false})
  // array form of connectedKinds/detected also works
  assert.deepEqual(classifyEntry(valid.agy,{connectedKinds:['agy'],detected:['agy'],mac:true}),{action:'already',selectable:false})
})

test('planIntakeImport keeps rejected entries and classifies valid ones',()=>{
  const parsed=parseIntakeConfig(cfg([valid.codex,{...valid.deepseek,secret:'x'}]))
  const plan=planIntakeImport(parsed,{connectedKinds:[],detected:['codex'],mac:true,claudeUsageOn:false})
  assert.equal(plan.entries.length,1)
  assert.equal(plan.entries[0].provider,'codex')
  assert.equal(plan.entries[0].action,'connect')
  assert.equal(plan.entries[0].selectable,true)
  assert.deepEqual(plan.rejected,[{index:1,reason:'unknown-field'}])
})

test('batchCandidates defaults to detected, unconnected, non-skipped quota tools plus mac claude usage',()=>{
  assert.deepEqual(
    batchCandidates({detected:['codex','grok','agy','claude','gemini'],connectedKinds:['codex'],skippedTools:new Set(['agy']),mac:true,claudeUsageOn:false}),
    ['grok','claude'])
  assert.deepEqual(
    batchCandidates({detected:['codex','grok','claude'],connectedKinds:[],skippedTools:new Set(),mac:false,claudeUsageOn:false}),
    ['codex'])
  assert.deepEqual(
    batchCandidates({detected:['codex','claude'],connectedKinds:[],mac:true,claudeUsageOn:true}),
    ['codex'])
  assert.deepEqual(batchCandidates({detected:['gemini','opencode','cursor'],mac:true}),[])
  assert.deepEqual(batchCandidates(),[])
})

test('export contains only fixed fields, collapses duplicate providers and leaks no secret, label or id',()=>{
  const out=buildIntakeExport({
    accounts:[
      {id:'codex',kind:'codex',label:'SECRET_LABEL_XYZ',secret:'SECRET_KEY_XYZ'},
      {id:'11111111-1111-1111-1111-111111111111',kind:'deepseek',label:'Wallet A',secret:'sk-hide-me'},
      {id:'22222222-2222-2222-2222-222222222222',kind:'deepseek',label:'Wallet B'},
      {id:'codex-sample',kind:'codex',sample:true},
      {id:'gemini-x',kind:'gemini'}
    ],
    prefs:{tokens:true,claudeLocalTokens:true}
  })
  assert.deepEqual(out,{schemaVersion:1,sources:[
    entry('codex','local_cli',['quota','usage'],'local_reference'),
    entry('deepseek','api',['quota'],'none'),
    entry('claude','local_usage',['usage'],'local_reference')
  ]})
  const raw=JSON.stringify(out)
  assert.doesNotMatch(raw,/SECRET_LABEL_XYZ|SECRET_KEY_XYZ|sk-hide-me|11111111|22222222|Wallet/)
  assert.deepEqual(buildIntakeExport({accounts:[{kind:'codex'}],prefs:{tokens:true,claudeLocalTokens:false}}).sources,
    [entry('codex','local_cli',['quota','usage'],'local_reference')])
  assert.deepEqual(buildIntakeExport({accounts:[],prefs:{}}),{schemaVersion:1,sources:[]})
})

test('agent prompt carries privacy rules and the strict schema in both languages',()=>{
  const zh=buildAgentPrompt(true)
  assert.match(zh,/不读取或输出我的聊天记录正文/)
  assert.match(zh,/不输出 API Key/)
  assert.match(zh,/quotapip-intake\.json/)
  assert.match(zh,/"schemaVersion":1/)
  assert.match(zh,/内置表单/)
  assert.match(zh,/local_reference/)
  const en=buildAgentPrompt(false)
  assert.match(en,/Do not read or output chat-record bodies/)
  assert.match(en,/Never output API keys/)
  assert.match(en,/quotapip-intake\.json/)
  assert.match(en,/"schemaVersion":1/)
  assert.match(en,/built-in form/)
  assert.match(en,/never authorized/)
  for(const p of ['codex','grok','agy','claude','gemini','opencode','cursor','minimax','deepseek','kimi','openrouter','siliconflow']){
    assert.ok(zh.includes(p)&&en.includes(p),p)
  }
})

test('runBatchConnect is sequential, keeps successes on partial failure and isolates retry kinds',async()=>{
  const calls=[]
  const connected=[]
  const results=await runBatchConnect(['codex','grok','agy'],async kind=>{
    calls.push(kind)
    if(kind==='grok')throw new Error('auth: bad token')
    connected.push(kind)
  })
  assert.deepEqual(calls,['codex','grok','agy'])
  assert.deepEqual(results,[
    {kind:'codex',ok:true},
    {kind:'grok',ok:false,error:'auth'},
    {kind:'agy',ok:true}
  ])
  assert.deepEqual(connected,['codex','agy'])
  const retry=results.filter(r=>!r.ok).map(r=>r.kind)
  assert.deepEqual(retry,['grok'])
  const second=await runBatchConnect(retry,async kind=>{connected.push(kind)})
  assert.deepEqual(second,[{kind:'grok',ok:true}])
  assert.deepEqual(connected,['codex','agy','grok'])
  const strErr=await runBatchConnect(['codex'],async()=>{throw 'missing'})
  assert.deepEqual(strErr,[{kind:'codex',ok:false,error:'missing'}])
  assert.deepEqual(await runBatchConnect([],async()=>{}),[])
})

const prefs=o=>({...defaults,lang:'en',interval:5,threshold:20,pin:null,...o})
function makeState(page,extra={}){
  return {page,now:1797850000,accounts:[],detected:[],mac:true,sample:false,skippedTools:new Set(),
    batchSelected:new Set(),batchResults:{},batchBusy:false,intakePreview:null,intakeSelected:new Set(),intakeResults:{},
    selected:'',prefs:prefs(),...extra}
}

test('onboarding renders batch selection, per-item results with retry, and detection-only extras without authorizing them',async()=>{
  language('en')
  const {view}=await import('../ui/view.js')
  const html=view(makeState('onboard-sources',{
    detected:['codex','grok','agy','claude','gemini','opencode','cursor'],
    batchSelected:new Set(['codex','grok']),
    batchResults:{codex:{kind:'codex',ok:true},grok:{kind:'grok',ok:false,error:'auth'}}
  }))
  assert.match(html,/7 local tools found/)
  assert.match(html,/data-batch="codex"/)
  assert.match(html,/Connect selected \(2\)/)
  assert.match(html,/data-do="select" data-id="codex"/)
  assert.doesNotMatch(html,/data-do="select" data-id="(gemini|opencode|cursor|claude)"/)
  assert.match(html,/data-do="portal" data-id="cursor"/)
  assert.match(html,/Optional local usage/)
  assert.match(html,/not authorized/)
  assert.match(html,/Sign in again/)
  assert.match(html,/data-do="onboard-retry" data-id="grok"/)
  assert.match(html,/View quotas/)
})

test('add page renders agent section, preview selection and extra-tool distinctions',async()=>{
  language('en')
  const {view}=await import('../ui/view.js')
  const preview={entries:[
    {index:0,provider:'codex',type:'local_cli',capabilities:['quota','usage'],credentialMode:'local_reference',action:'connect',selectable:true},
    {index:1,provider:'deepseek',type:'api',capabilities:['quota'],credentialMode:'none',action:'needs-form',selectable:false},
    {index:2,provider:'gemini',type:'detected',capabilities:[],credentialMode:'none',action:'unsupported',selectable:false}
  ],rejected:[{index:3,reason:'unknown-field'}]}
  const html=view(makeState('add',{
    detected:['claude','gemini','opencode','cursor'],
    intakePreview:preview,
    intakeSelected:new Set([0])
  }))
  assert.match(html,/Let my AI help connect/)
  assert.match(html,/Copy prompt/)
  assert.match(html,/Import sanitized JSON/)
  assert.match(html,/Export my config/)
  assert.match(html,/data-do="intake-file"/)
  assert.match(html,/data-do="claude-usage-optin" data-id="claude"/)
  assert.doesNotMatch(html,/data-do="select" data-id="(gemini|opencode|cursor|claude)"/)
  assert.match(html,/Import preview/)
  assert.match(html,/Ready to connect/)
  assert.match(html,/Key needed in built-in form/)
  assert.match(html,/Rejected entries/)
  assert.match(html,/data-intake="0"/)
  assert.doesNotMatch(html,/data-intake="1"/)
  assert.match(html,/Connect selected &amp; import|Connect selected & import/)
})

test('connection page guards unknown detected-only kinds instead of crashing',async()=>{
  language('en')
  const {view}=await import('../ui/view.js')
  const html=view(makeState('connect',{selected:'gemini',detected:['gemini'],mac:false}))
  assert.match(html,/Detection only/)
  assert.doesNotMatch(html,/id="connection"/)
})
