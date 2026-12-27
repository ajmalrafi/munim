import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {applyAttempt,launch,sync,tracePrices,historyOffers,spokenTotal} from '../src/sarvam/campaign.js'
import {greeting} from '../src/sarvam/greetings.js'
import {report,trackHistory,historyStore} from '../src/history.js'
import {priceRecovery} from '../src/price-recovery.js'
import {campaignCard,campaignCsv,campaignLink} from '../public/history.js'

function fixture() {
  return {config:{campaign:'test',key:'never-include-this',numbers:['+919000000000']},cohort:'batch',
    brief:{goal:'bargain',request:'100 samosas',target:1000,ceiling:2000},historyId:randomUUID(),
    created:Date.now(),signal:new AbortController().signal,
    calls:[{id:0,phone:true,stage:'dialing',name:'Vendor',remoteId:randomUUID(),turns:[]}]}
}
const once={attempt_id:'a1',end_datetime:'2026-12-26T12:03:00Z',duration_in_seconds:62.5,interaction_id:'fixture'}
const never=()=>{throw Error('Unexpected API request')}

test('speech language survives English rewriting and typed scripts choose a localized consent greeting',()=>{
  for (const [request,requestLanguage,name] of [
    ['chairs','ml-IN','Malayalam'],['chairs','hi-IN','Hindi'],['कुर्सियाँ चाहिए','','Hindi'],
    ['سو کرسیاں','','Hindi'],['চেয়ার','','Bengali'],['நாற்காலிகள்','','Tamil'],
    ['chairs','od-IN','Odia'],['chairs','en-IN','English'],['chairs','unknown','English']
  ]) {
    const msg=greeting({request,requestLanguage})
    assert.equal(msg.initial_language_name,name)
    assert.equal(msg.initial_bot_message.startsWith('Hello'),name==='English')
  }
})

test('each direct or scheduled recipient gets the original speech language and consent message',async t=>{
  let sent=[]
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    const payload=JSON.parse(opts.body)
    if (payload.users) {
      sent.push(...payload.users.map(u=>u.app_overrides))
      return Response.json({cohort_id:'mock',status:'completed'})
    }
    sent.push(payload.app_config.app_overrides)
    return Response.json({attempt_id:randomUUID()})
  })
  for (const single of [true,false]) {
    for (const [code,language] of Object.entries({hi:'Hindi',en:'English',as:'Assamese',bn:'Bengali',gu:'Gujarati',
      kn:'Kannada',ml:'Malayalam',mr:'Marathi',od:'Odia',pa:'Punjabi',ta:'Tamil',te:'Telugu'})) {
      const run=fixture()
      run.config.single=single
      run.config.numbers.push('+919000000001')
      run.calls.push({...run.calls[0],id:1,remoteId:randomUUID()})
      run.brief.requestLanguage=code+'-IN'
      sent=[]
      await launch(run,run.config)
      assert.equal(sent.length,2)
      for (const override of sent) {
        assert.equal(override.initial_language_name,language)
        assert.ok(override.initial_bot_message.length>50)
        assert.equal(override.initial_bot_message.startsWith('Hello'),code==='en')
        assert.doesNotMatch(override.initial_bot_message,/samosa|1000|2000/)
      }
    }
  }
})

test('vendor total matching opening plus delivery verifies the quote without implying agreement or savings',async()=>{
  const run=fixture(),c=run.calls[0]
  run.brief={goal:'quote',request:'100 chairs'}
  const messages=[{role:'user',content:'डिलीवरी के 200 रुपये और बाकी 2700 में सब कुछ।'},
    {role:'assistant',content:'Is that correct?'}]
  await applyAttempt(run,c,{...once,connectivity_status:'connected'},async()=>({messages}),never,async()=>({opening:2500}))
  const row=report(run),call=row.calls[0]
  assert.deepEqual([call.opening,call.closing,call.quoted,call.verified,call.savings],[2500,2700,null,2700,null])
  assert.equal(call.verificationSource,'vendor_statement')
  assert.equal(c.proof,undefined)
  assert.equal(c.priceRetries,0)
  assert.match(campaignCard(row),/₹2,700/)
  assert.match(campaignLink(row),/Best verified ₹2,700/)
  assert.doesNotMatch(campaignCard(row),/unverified/)
  assert.match(campaignCsv(row),/2700/)
  const [offer]=await historyOffers(row)
  assert.equal(offer.reported,2700)
  assert.equal(offer.total,null)
  assert.match(offer.reason,/reconfirm terms/)
  assert.equal(spokenTotal([{role:'user',content:'₹3,15,000 all inclusive'}]),315000)
  for (const content of ['3-12 कर लो।','2500 plus 200','2700 each all inclusive','Around 2700 all included','2500-2700 all inclusive','Yes']) {
    assert.equal(spokenTotal([{role:'user',content},{role:'assistant',content:'312000 all inclusive'}]),undefined)
  }
})

test('price verification requires vendor evidence, matching amounts, and no withdrawal',async()=>{
  for (const [content,prices,verified] of [
    ['₹2,700 all inclusive',{opening:2500,quoted:2700},2700],
    ['2700 all inclusive',{opening:2500,quoted:2600},null],
    ['डिलीवरी के 300 रुपये और बाकी 2700 में सब कुछ।',{opening:2500},null],
    ['डिलीवरी के 200 रुपये और बाकी 2700 में सब कुछ।',{opening:2500,quoted:2600},null],
    ['2700 all inclusive',{withdrawn:true},null],
    ['Another vendor quoted 2700 all inclusive',{quoted:2700},null],
    ['3-12 कर लो।',{quoted:312000},null],
    ['yes',{quoted:2700},null],
    ['2700 all inclusive',{},null]
  ]) {
    const run=fixture(),c=run.calls[0]
    const messages=[{role:'user',content},{role:'assistant',content:'2700 all inclusive'}]
    await applyAttempt(run,c,{...once,connectivity_status:'connected'},async()=>({messages}),never,async()=>prices)
    assert.equal(report(run).calls[0].verified,verified,content)
  }
})

test('a verified vendor price never gets backfilled as a tool event',async()=>{
  const row={id:'chairs',goal:'quote',calls:[{outcome:'Answered',attemptId:'a',opening:2500,closing:2700,
    verified:2700,verificationSource:'vendor_statement',quoted:null}]}
  let reads=0
  const worker=priceRecovery({},()=>false,async()=>{reads++;return {quoted:2500}})
  assert.equal((await worker.repair(row)).calls[0].quoted,null)
  assert.equal(reads,0)
})

test('late quote events persist in order without replaying transcripts, reviews or calls',async t=>{
  const run=fixture(),c=run.calls[0]
  const event=(event,amount_inr)=>({event_type:'ServerToolEvent.record_quote',input:{args:{event,amount_inr}}})
  let traces=0,transcripts=0,saved
  const paths=[]
  trackHistory(run,{save:async row=>{saved=structuredClone(row)}})
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    const path=new URL(url).pathname
    paths.push([opts.method,path.split('/').at(-1)])
    if (path.endsWith('/attempts')) return Response.json({items:[{...once,campaign_id:'test',cohort_id:'batch',
      user_identifier:c.remoteId,connectivity_status:'connected'}]})
    if (path.endsWith('/transcripts/fixture')) {
      transcripts++
      return Response.json({messages:[{role:'user',content:'private words'}]})
    }
    if (!path.endsWith('/traces/fixture')) return never()
    if (++traces===1) return new Response(null,{status:503})
    const events=[event('opening',300000)]
    if (traces>2) events.push(event('all_in',320000),event('all_in',315000))
    return Response.json({interaction_id:'fixture',turns:[{events}]})
  })
  for (const expected of [[null,null,'In progress'],[300000,null,'In progress'],[300000,315000,'Complete']]) {
    await sync(run,run.config)
    await run.capture()
    assert.deepEqual([saved.calls[0].opening,saved.calls[0].quoted,saved.status],expected)
  }
  await sync(run,run.config)
  assert.equal(transcripts,1)
  assert.equal(traces,3)
  assert.equal(paths.length,5)
  assert.ok(paths.every(([method])=>method==='GET'))
  assert.equal(saved.calls[0].verified,null)
  assert.doesNotMatch(JSON.stringify(saved),/private words/)
})

test('late transcripts do not block trace prices and empty traces stop retrying',async t=>{
  const run=fixture(),c=run.calls[0]
  const a={...once,connectivity_status:'connected'}
  await applyAttempt(run,c,a,async()=>({messages:[]}),never,async()=>({opening:1800}))
  assert.equal(report(run).calls[0].opening,1800)
  await applyAttempt(run,c,a,async()=>({messages:[{role:'user',content:'hello'}]}),never,async()=>({}))
  let reads=0
  t.mock.method(globalThis,'fetch',async()=>{reads++;return Response.json({})})
  for (let i=0;i<10;i++) await sync(run,run.config)
  assert.equal(reads,3)
  assert.equal(report(run).status,'Complete')
  assert.equal(report(run).calls[0].quoted,null)
})

test('backfill pages through old reports, joins concurrent reads and only patches missing evidence',async()=>{
  const answered={outcome:'Answered',attemptId:'a',verified:null,quoted:null,opening:null}
  const rows=[
    {id:'one',calls:[{...answered,opening:2000},{...answered,attemptId:'b',quoted:1500},
      {...answered,detail:'Withdrawn'},{...answered,outcome:'No answer'},{...answered,detail:'Opted out'}]},
    {id:'two',calls:[{...answered,attemptId:'c'}]},
    {id:'three',goal:'availability',calls:[answered]}
  ]
  const reads=[],writes=[]
  const store={
    list:async offset=>({items:[structuredClone(rows[offset])],next:offset<2?offset+1:null}),
    get:async id=>structuredClone(rows.find(r=>r.id===id)),
    save:async row=>{writes.push(row.id);rows[rows.findIndex(r=>r.id===row.id)]=structuredClone(row)}
  }
  const worker=priceRecovery(store,()=>false,async (row,index)=>{
    reads.push(row.calls[index].attemptId)
    return {interactionId:'test',opening:1800,quoted:1450}
  })
  await Promise.all([worker.scan(),worker.repair(rows[0])])
  assert.deepEqual(reads,['a','b','c'])
  assert.deepEqual(writes,['one','two'])
  assert.deepEqual(rows[0].calls.slice(0,2).map(c=>[c.opening,c.quoted,c.verified]),[[2000,1450,null],[1800,1500,null]])
  assert.equal(rows[1].calls[0].quoted,1450)
  await worker.scan()
  assert.equal(writes.length,2)
})

test('recovery retries storage failures and discards superseded attempts',async t=>{
  const row={id:'saved',calls:[{outcome:'Answered',attemptId:'one'}]}
  let now=100000,writes=0
  t.mock.method(Date,'now',()=>now)
  const store={get:async()=>structuredClone(row),save:async()=>{if (++writes===1) throw Error('unavailable')}}
  const worker=priceRecovery(store,()=>false,async()=>({interactionId:'trace',quoted:1200}))
  assert.equal((await worker.repair(row)).calls[0].quoted,undefined)
  now+=60000
  assert.equal((await worker.repair(row)).calls[0].quoted,1200)
  now+=60000
  const stale=structuredClone(row)
  row.calls[0].attemptId='two'
  assert.equal((await worker.repair(stale)).calls[0].quoted,undefined)
  assert.equal(writes,2)
})

test('background recovery saves a late trace without opening a report and stops after two retries',async t=>{
  const timers=[]
  let now=100000,reads=0,writes=0
  t.mock.method(Date,'now',()=>now)
  t.mock.method(globalThis,'setTimeout',(fn,delay)=>{
    timers.push(async()=>{now+=delay;await fn()})
    return {unref(){}}
  })
  let row={id:'late',calls:[{outcome:'Answered',attemptId:'attempt'}]}
  const store={get:async()=>structuredClone(row),save:async value=>{row=value;writes++}}
  const worker=priceRecovery(store,()=>false,async()=>{
    if (++reads===1) throw Error('Still processing')
    return {interactionId:'late-trace',opening:1800,quoted:1650}
  })
  worker.schedule(row)
  await timers.shift()()
  await timers.shift()()
  assert.equal(row.calls[0].quoted,1650)
  assert.equal(writes,1)
  assert.equal(timers.length,0)
  row={id:'empty',calls:[{outcome:'Answered',attemptId:'empty'}]}
  priceRecovery(store,()=>false,async()=>({})).schedule(row)
  await timers.shift()()
  await timers.shift()()
  assert.equal(timers.length,0)
  assert.equal(writes,1)
})

test('stopped callbacks retain agent-reported prices without verification or transcript storage',async t=>{
  const run=fixture(), c=run.calls[0]
  const event=(event,amount_inr)=>({event_type:'ServerToolEvent.record_quote',input:{args:{event,amount_inr}}})
  const trace={interaction_id:'fixture',turns:[{events:[event('opening',300000),event('all_in',315000),event('confirmed',312000)]}]}
  assert.deepEqual(tracePrices(trace,'unrelated'),{})
  t.mock.method(globalThis,'fetch',async url=>{
    const path=new URL(url).pathname
    if (path.endsWith('/attempts')) return Response.json({items:[{...once,campaign_id:'test',cohort_id:'batch',
      user_identifier:c.remoteId,connectivity_status:'connected'}]})
    if (path.endsWith('/transcripts/fixture')) return Response.json({messages:[
      {role:'user',content:'private words'},{role:'assistant',content:'Please confirm.'}]})
    if (path.endsWith('/traces/fixture')) return Response.json(trace)
    return never()
  })
  await sync(run,run.config)
  assert.equal(c.stage,'closed')
  assert.equal(c.turns.length,2)
  const data=report(run), call=data.calls[0]
  assert.deepEqual([call.opening,call.quoted,call.verified,call.savings],[300000,315000,null,null])
  assert.doesNotMatch(JSON.stringify(data),/private words/)
  assert.match(campaignCard(data),/View conversation and prices/)
  call.turns=[{speaker:'Vendor',text:'<script>private words</script>'}]
  assert.match(campaignCard(data),/&lt;script&gt;private words/)
  assert.match(campaignCard(data),/class="translateButton" data-translate="0"><svg[\s\S]*<span>Translate<\/span>/)
  const link=campaignLink(data,20)
  assert.ok(link.includes('href="/campaigns/'+data.id+'?offset=20"'))
  assert.doesNotMatch(link,/private words|data-analyse|data-translate/)
  assert.doesNotMatch(campaignCsv(data),/private words/)
  trace.turns[0].events.push(event('void',0))
  assert.deepEqual(tracePrices(trace,'fixture'),{})
})

test('direct batch isolates callbacks and results, including an uncertain submission without retries',async t=>{
  const run=fixture()
  delete run.cohort
  run.config.single=true
  run.config.numbers.push('+919000000001','+919000000002')
  run.calls=run.config.numbers.map((_,id)=>({...run.calls[0],id,remoteId:randomUUID()}))
  const submissions=[]
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if (opts.method==='POST') {
      submissions.push(JSON.parse(opts.body))
      if (submissions.length===2) throw Error('timeout')
      return Response.json({attempt_id:'a'+submissions.length})
    }
    return Response.json({items:[
      {attempt_id:'a3',connectivity_status:'no_answer'},
      {attempt_id:'unrelated',connectivity_status:'failed'},
      {attempt_id:'a1',connectivity_status:'busy'}
    ]})
  })
  await launch(run,run.config)
  await sync(run,run.config)
  assert.deepEqual(submissions.map(p=>p.user_config.user_phone_number),run.config.numbers)
  assert.deepEqual(submissions.map(p=>p.app_config.agent_variables.dial_ref),run.calls.map(c=>c.remoteId))
  const data=report(run)
  assert.equal(data.mode,'Campaign')
  assert.deepEqual(data.calls.map(c=>c.attemptId),['a1',null,'a3'])
  assert.deepEqual(data.calls.map(c=>c.outcome),['Busy','Submission uncertain','No answer'])
})

test('missed and rejected attempts end without extra calls or review',async()=>{
  for (const [status,next,outcome] of [['rejected','retry','Declined'],['no_answer','no_retry','No answer'],['not_picked_up','','No answer']]) {
    const run=fixture(), c=run.calls[0]
    await applyAttempt(run,c,{...once,connectivity_status:status,next_action_status:next},never,never)
    assert.equal(c.stage,'closed')
    assert.equal(report(run).calls[0].outcome,outcome)
    assert.equal(report(run).calls[0].quoted,null)
  }
})

test('history analysis separates verified, over-budget, unanswered and unconfirmed records',async()=>{
  const row={goal:'bargain',ceiling:1800,calls:[
    {number:'private',outcome:'Answered',verified:1750,quoted:1750},
    {outcome:'No answer'}, {outcome:'Answered',quoted:1400},
    {outcome:'Answered',verified:1900,quoted:1900}
  ]}
  const offers=await historyOffers(row)
  assert.deepEqual(offers.map(o=>o.total),[1750,null,null,null])
  assert.equal(offers[2].reported,1400)
  assert.doesNotMatch(JSON.stringify(offers),/private/)
  await assert.rejects(historyOffers({calls:[row.calls[1]]}),/No recorded prices/)
  const card=campaignCard({...row,calls:row.calls.map(c=>({...c,attempts:[]}))})
  assert.match(card,/Analyse campaign/)
})

test('history separates wrong numbers, no answer, busy, unreachable and failed calls',async()=>{
  for (const [status,reason,expected] of [
    ['no_answer',null,'No answer'],['busy',null,'Busy'],['failed','unallocated_number','Wrong number'],
    ['failed','subscriber_not_reachable','Unreachable'],['failed','provider error','Failed'],
    ['connected','answering_machine','Voicemail'],['connected',null,'Wrong number']
  ]) {
    const r=fixture()
    await applyAttempt(r,r.calls[0],{...once,connectivity_status:status,failure_reason:reason},
      async()=>({messages:[{role:'user',content:'Sorry, wrong number.'}]}),never)
    const data=report(r)
    assert.equal(data.calls[0].outcome,expected)
    assert.equal(data.calls[0].duration,62.5)
    assert.equal(data.calls[0].verified,null)
    assert.equal(data.status,'Complete')
    assert.doesNotMatch(JSON.stringify(data),/never-include-this|Sorry, wrong number|remoteId/)
  }
})

test('accepted price and savings require agreement plus matching callback proof',async()=>{
  const run=fixture(), c=run.calls[0]
  c.liveQuote={phase:'confirmed',opening:2500,amount:1700,slot:'',interaction:'fixture'}
  await applyAttempt(run,c,{...once,connectivity_status:'connected'},async()=>({messages:[
    {role:'assistant',content:'verify the total'},{role:'user',content:'yes private'}]}),
    async()=>({acceptTurn:1,initial:2500,final:1700,confirmed:true,dropTurn:-1}))
  const data=report(run)
  const call=data.calls[0]
  assert.deepEqual([call.outcome,call.opening,call.verified,call.savings],['Answered',2500,1700,800])
  assert.ok(!JSON.stringify(data).includes('yes private'))
  assert.match(campaignCard(data),/Best verified ₹1,700/)
  assert.match(campaignCard(data),/1:03/)
  data.request='=unsafe,<b>test'
  assert.ok(!campaignCard(data).includes('<b>test'))
  assert.ok(campaignCsv(data).includes("'=unsafe,"))
  c.mismatch=true
  assert.equal(report(run).calls[0].verified,null)
  assert.equal(report(run).calls[0].savings,null)
})

test('analytics keeps prior attempts and filters unrelated campaigns',async t=>{
  const run=fixture()
  const base={campaign_id:'test',cohort_id:'batch',user_identifier:run.calls[0].remoteId,connectivity_status:'busy'}
  t.mock.method(globalThis,'fetch',async()=>Response.json({items:[
    {...base,attempt_id:'a2',retry_attempt:1,connectivity_status:'no_answer'},
    {...base,attempt_id:'a1'}, {...base,attempt_id:'a3',retry_attempt:2,campaign_id:'other'}
  ]}))
  await sync(run,run.config)
  const [c]=report(run).calls
  assert.equal(c.outcome,'No answer')
  assert.deepEqual(c.attempts.map(a=>a.id),['a1','a2'])
  assert.equal(c.duration,null)
})

test('ordered snapshots survive reopening local storage, never mix separate runs',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'munim-history-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const store=historyStore({dir})
  const run=fixture()
  trackHistory(run,store)
  const first=run.capture()
  run.calls[0].liveQuote={opening:2500,amount:2200,phase:'over_limit'}
  await Promise.all([first,run.capture()])
  const other=fixture()
  other.created=run.created+1000
  await store.save(report(other))
  const {items}=await historyStore({dir}).list()
  assert.equal(items.length,2)
  assert.equal(items[0].id,other.historyId)
  assert.equal(items[1].calls[0].quoted,2200)
  assert.equal(items[1].calls[0].verified,null)
  assert.equal(items[1].calls[0].detail,'Above limit')
  const saved=historyStore({dir})
  assert.deepEqual(await saved.get(run.historyId),items[1])
  assert.equal(await saved.get('invalid'),null)
})

test('Render storage uses server-side upserts, reports errors and retries',async t=>{
  const key='sb_secret_'+randomUUID()
  const store=historyStore({url:'https://fixture.supabase.co',key,render:true})
  assert.equal(historyStore({render:true}).ready,false)
  const run=fixture()
  let count=0,row
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.pathname,'/rest/v1/munim_campaigns')
    assert.equal(options.headers.apikey,key)
    if (options.method==='POST') {
      if (++count===1) return new Response('',{status:503})
      assert.equal(url.searchParams.get('on_conflict'),'id')
      row=JSON.parse(options.body)
      return new Response(null,{status:204})
    }
    if (url.searchParams.has('id')) {
      assert.equal(url.searchParams.get('id'),'eq.'+run.historyId)
      assert.equal(url.searchParams.get('limit'),'1')
    }
    return Response.json([row])
  })
  trackHistory(run,store)
  assert.equal(await run.capture(),false)
  assert.equal(await run.capture(),true)
  assert.equal(run.historyError,false)
  assert.equal((await store.list()).items[0].id,run.historyId)
  assert.equal((await store.get(run.historyId)).id,run.historyId)
})
