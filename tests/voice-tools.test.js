import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {maxPrice} from '../src/quotes/policy.js'
import {register,unregister,handleTool} from '../src/sarvam/tools.js'

const contract=JSON.parse(readFileSync(new URL('../docs/voice/tools.openapi.json',import.meta.url)))
function fixture(t,target=1500,brief) {
  const run={signal:new AbortController().signal,brief:brief??{date:'2099-01-01',start:'10:00',end:'13:00',target,ceiling:2400},
    calls:Array.from({length:5},()=>({remoteId:randomUUID(),stage:'dialing'}))}
  register(run)
  t.after(()=>unregister(run))
  return run.calls.map(c=>{
    const args={dial_ref:c.remoteId,interaction_id:randomUUID(),revision:0}
    function put(event,amount_inr,slot_ist='',firm=false,share_price=false) {
      const response=handleTool('record_quote',{...args,event,amount_inr,slot_ist,firm,share_price})
      if (response.action!=='stop') args.revision=response.revision
      return response.action
    }
    function compare() {return handleTool('get_lowest_live_quote',args)}
    function price(amount,slot='10:30',firm=false) {
      assert.equal(put('opening',amount),'probe')
      return put('all_in',amount,slot,firm)
    }
    return {c,args,price,put,compare}
  })
}

test('same-job anonymous match, two questions max, exact readback',t=>{
  const [a,b]=fixture(t)
  assert.equal(a.price(1600,'10:30',true),'readback')
  assert.equal(a.put('confirmed',1600,'10:30',true,true),'finish')
  assert.equal(b.price(2000),'compare')
  const first=b.compare()
  assert.deepEqual(first,{action:'match',revision:2,amount_inr:1600})
  assert.deepEqual(b.compare(),first)
  // Cannot confirm without completing readback after a counter decision
  assert.equal(b.put('confirmed',2000,'10:30'),'stop')
  // Cannot raise price without marking firm
  assert.equal(b.put('all_in',2100,'10:30',false),'stop')
  assert.equal(b.put('all_in',1800,'10:30'),'compare')
  assert.equal(b.compare().action,'ask_best')
  assert.equal(b.put('all_in',1700,'10:30'),'readback')
  assert.equal(b.compare().action,'readback')
  assert.equal(b.put('confirmed',1600,'10:30'),'stop')
  assert.equal(b.put('confirmed',1700,'10:30'),'finish')
  assert.equal(b.c.liveQuote.rounds,2)
})

test('exclude stale, private, mismatched and other-job offers',t=>{
  const [a,b,c,d,e]=fixture(t)
  const [foreign]=fixture(t)
  for(const room of [a,b,c,d,foreign]) {
    const slot=room===c?'11:00':'10:30'
    room.price(1200,slot,true)
    room.put('confirmed',1200,slot,true,room!==b)
  }
  a.c.liveQuote.until=Date.now()-1
  d.c.mismatch=true
  e.price(2000)
  assert.deepEqual(e.compare(),{action:'ask_target',amount_inr:1500,revision:2})
})

test('hosted string revision advances only for canonical values on the registered call',t=>{
  const [a]=fixture(t,0,{request:'Wholesale order',goal:'bargain'})
  const body={...a.args,event:'opening',amount_inr:300000,slot_ist:'',firm:false,share_price:false}
  for (const revision of ['00','',null,'0.0',' 0','1']) {
    assert.equal(handleTool('record_quote',{...body,revision}).action,'stop')
  }
  assert.equal(handleTool('record_quote',{...body,revision:'0'}).action,'probe')
  const allIn={...body,event:'all_in',amount_inr:315000}
  assert.equal(handleTool('record_quote',{...allIn,revision:'0'}).action,'stop')
  assert.equal(handleTool('record_quote',{...allIn,revision:'1'}).action,'compare')
  assert.equal(handleTool('get_lowest_live_quote',{...a.args,revision:'2'}).action,'ask_best')
})

test('text connector fields keep exact amounts, explicit consent, binding and revision checks',t=>{
  const [vendor]=fixture(t,0,{goal:'bargain'})
  const opening={...vendor.args,revision:'0',event:'opening',amount_inr:'2500',slot_ist:'',firm:'false',share_price:'false'}
  const record=patch=>handleTool('record_quote',{...opening,...patch})
  for (const bad of [{interaction_id:''},{dial_ref:''},{revision:''},{amount_inr:'2,500'},{amount_inr:'2.5e3'},
    {firm:'no'},{share_price:'yes'},{share_price:'true'},{amount_inr:'02500'},{slot_ist:null}])
    assert.equal(record(bad).action,'stop')
  assert.equal(record({}).action,'probe')
  const total={revision:'1',event:'all_in',amount_inr:'2700'}
  assert.equal(record(total).action,'compare')
  assert.equal(handleTool('get_lowest_live_quote',{...vendor.args,revision:'2'}).action,'ask_best')
  assert.equal(record({...total,revision:'2',amount_inr:'2500',firm:'true'}).action,'readback')
  assert.equal(record({revision:'3',event:'confirmed',firm:'true'}).action,'finish')
  assert.equal(vendor.c.liveQuote.permitted,false)
})

test('wrong interaction, stale tool output, late tool call, out of window and duplicate delivery',t=>{
  const [a]=fixture(t,0)
  const request={...a.args,event:'opening',amount_inr:1250,slot_ist:'',firm:false,share_price:false}
  const saved=handleTool('record_quote',request)
  assert.deepEqual(handleTool('record_quote',request),saved)
  assert.equal(handleTool('record_quote',{...request,amount_inr:1000}).action,'stop')
  a.args.revision=saved.revision
  assert.equal(a.put('all_in',1250,'13:00'),'stop')
  assert.equal(a.put('all_in',1250,'10:30'),'compare')
  assert.equal(handleTool('get_lowest_live_quote',{...a.args,interaction_id:'other'}).action,'stop')
  assert.equal(handleTool('get_lowest_live_quote',a.args,Date.now()+121000).action,'stop')
  assert.equal(a.compare().action,'ask_best')
  assert.equal(a.put('opt_out',0),'stop')
  assert.equal(a.compare().action,'stop')
})

test('tool names, request bodies, maxPrice and response enums stay aligned',t=>{
  const [a]=fixture(t)
  assert.equal(contract.components.schemas.Decision.properties.amount_inr.maximum,maxPrice)
  assert.equal(contract.paths['/voice/record_quote'].post.requestBody.content['application/json'].schema.properties.amount_inr.maximum,maxPrice)
  for(const op of Object.values(contract.paths)) {
    const {operationId,requestBody}=op.post
    const shape=requestBody.content['application/json'].schema
    const args={...a.args}
    if (operationId==='record_quote') Object.assign(args,{event:'opening',slot_ist:'',firm:false,share_price:false,amount_inr:1500})
    assert.deepEqual(Object.keys(args).sort(),[...shape.required].sort())
    const result=handleTool(operationId,args)
    assert.ok(contract.components.schemas.Decision.properties.action.enum.includes(result.action))
  }
})

test('fixed opening stays firm, changed scope and no permission cannot leak an offer',t=>{
  const [a,b]=fixture(t)
  assert.equal(a.put('opening',1800,'',true),'probe')
  assert.equal(a.put('all_in',1800,'10:30'),'readback')
  assert.equal(a.compare().action,'readback')
  assert.equal(a.put('confirmed',1800,'10:30',true,true),'finish')
  assert.equal(a.put('void',0),'stop')
  b.price(2100)
  assert.equal(handleTool('get_lowest_live_quote',{...b.args,job_id:'foreign'}).action,'stop')
  assert.equal(b.compare().action,'ask_target')
  assert.equal(b.put('all_in',1800,'11:00'),'stop')
})

test('phone bargaining may counter an expensive opening but never confirm above the private ceiling',t=>{
  const [a,b,c]=fixture(t,1000,{request:'100 samosas',goal:'bargain',target:1000,ceiling:2000})
  assert.equal(a.price(2400,'',true),'stop')
  assert.equal(a.put('confirmed',2400),'stop')
  assert.equal(b.price(2600,''),'compare')
  assert.equal(b.compare().amount_inr,1000)
  assert.equal(b.put('all_in',2300),'compare')
  assert.equal(b.compare().action,'ask_best')
  assert.equal(b.put('all_in',2001),'stop')
  assert.equal(b.compare().action,'stop')
  assert.equal(c.price(2500,''),'compare')
  assert.equal(c.compare().action,'ask_target')
  assert.equal(c.put('all_in',2000,'',true),'readback')
  assert.equal(c.put('confirmed',2000),'finish')
})

test('each flexible phone vendor gets a counter even at or below target, never an upward bid',t=>{
  const [a,b,c]=fixture(t,1000,{goal:'bargain',target:1000,ceiling:2000})
  for (const [vendor,amount] of [[a,1000],[b,900]]) {
    assert.equal(vendor.price(amount,''),'compare')
    assert.deepEqual(vendor.compare(),{action:'ask_best',amount_inr:0,revision:2})
    assert.equal(vendor.put('all_in',amount-50),'readback')
  }
  assert.equal(c.price(950,'',true),'readback')
})

test('a repeated all-in amount after bargaining needs readback and explicit confirmation',t=>{
  const [vendor]=fixture(t,0,{goal:'bargain',target:1000,ceiling:1600})
  assert.equal(vendor.price(1500,''),'compare')
  assert.equal(vendor.compare().action,'ask_target')
  assert.equal(vendor.put('all_in',1500),'readback')
  assert.equal(vendor.c.liveQuote.phase,'priced')
  assert.equal(vendor.put('confirmed',1500),'finish')
})

test('unscheduled wholesale phone quotes accept an empty slot and skip negotiation',t=>{
  const [vendor]=fixture(t,0,{goal:'quote',target:0,ceiling:0})
  assert.equal(vendor.price(175000,''),'readback')
  vendor.put('confirmed',175000,'',true,false)
  assert.ok(Number.isFinite(vendor.c.liveQuote?.until))
})
