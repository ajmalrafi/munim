import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {register,unregister,handleTool} from '../src/sarvam/tools.js'

const contract=JSON.parse(readFileSync(new URL('../docs/voice/tools.openapi.json',import.meta.url)))
function fixture(t,target=1500) {
  const run={signal:new AbortController().signal,brief:{date:'2099-01-01',start:'10:00',end:'13:00',target,ceiling:2400},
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

test('tool names, request bodies and response enums stay aligned',t=>{
  const [a]=fixture(t)
  for(const op of Object.values(contract.paths)) {
    const {operationId,requestBody}=op.post
    const shape=requestBody.content['application/json'].schema
    const args={...a.args}
    if (operationId==='record_quote') Object.assign(args,{event:'opening',slot_ist:'',firm:false,share_price:false,amount_inr:1500})
    assert.deepEqual(Object.keys(args).sort(),shape.required.toSorted())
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
