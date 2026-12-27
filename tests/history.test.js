import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {applyAttempt,launch,sync,tracePrices,historyOffers} from '../src/sarvam/campaign.js'
import {report,trackHistory,historyStore} from '../src/history.js'
import {campaignCard,campaignCsv,campaignLink} from '../public/history.js'

function fixture() {
  return {config:{campaign:'test',key:'never-include-this',numbers:['+919000000000']},cohort:'batch',
    brief:{goal:'bargain',request:'100 samosas',target:1000,ceiling:2000},historyId:randomUUID(),
    created:Date.now(),signal:new AbortController().signal,
    calls:[{id:0,phone:true,stage:'dialing',name:'Vendor',remoteId:randomUUID(),turns:[]}]}
}
const once={attempt_id:'a1',end_datetime:'2026-12-26T12:03:00Z',duration_in_seconds:62.5,interaction_id:'fixture'}
const never=()=>{throw Error('Unexpected API request')}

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
