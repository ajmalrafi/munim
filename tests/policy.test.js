import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateBrief,join,negotiate,eligibility,book,decide,isBareYes} from '../src/quotes/policy.js'

test('standalone regional affirmations confirm the quoted price only after readback',()=>{
  for (const text of ['ஆம்','ஆமாம்.','അതെ','हाँ।','হ্যাঁ','ಹೌದು','అవును','ਹਾਂ','હા','होय','ହଁ','ہاں۔']) {
    assert.ok(isBareYes(text),text)
    const b=validateBrief({request:'10 chairs',goal:'quote'})
    const c={id:0,name:'Vendor A',turns:[],counters:0}
    join(c,b)
    negotiate(c,b,{intent:'offer',total:9000},{speaker:c.name,text:'9000'})
    for(const stage of ['readback','quoted']) {
      negotiate(c,b,{intent:'yes',total:0,uncertain:false},{speaker:c.name,text})
      assert.equal(c.stage,stage,text)
      assert.equal(c.total,9000)
    }
  }
  for (const text of ['ஆம்?', 'ஆம் ஆனால் GST தனி', 'हाँ 500 और', 'അതെ, പക്ഷേ', 'no', 'yes, subject to stock']) {
    assert.equal(isBareYes(text),false,text)
  }
})

const brief=validateBrief({locality:'Indiranagar',date:'2099-12-28',start:'10:00',end:'13:00',target:1000,ceiling:1200})
function open() {
  const call={id:0,name:'AC',turns:[],counters:0}
  join(call,brief)
  return call
}

function reply(call,intent,total=0,text='हाँ',uncertain=false) {
  negotiate(call,brief,{intent,total,uncertain,slot:'10:30'},{speaker:'AC',text,time:Date.now()})
}

test('fees and modified terms require a new total and a new readback',()=>{
  const c=open()
  reply(c,'offer',850,'850 plus travel',true)
  assert.equal(c.opening,undefined)
  reply(c,'firm',1150,'1150 fixed')
  assert.equal(c.stage,'readback')
  reply(c,'yes',0,'हाँ लेकिन extra tax',true)
  reply(c,'yes')
  assert.ok(eligibility(c,brief))
  reply(c,'offer',990,'990 all in')
  assert.equal(c.stage,'counter')
  assert.doesNotMatch(c.turns.at(-1).text,/1000|1200/)
  reply(c,'firm',990,'990 final')
  assert.equal(c.stage,'readback')
  reply(c,'yes')
  assert.equal(eligibility(c,brief),'')
  assert.equal(c.total,990)
  assert.equal(c.turns[c.proof].text,'हाँ')
  assert.match(c.turns[c.proof-1].text,/990/)
})

test('at most two counters, private limit and expiry enforced',()=>{
  const c=open()
  reply(c,'offer',1600,'1600')
  assert.equal(c.stage,'probe')
  reply(c,'yes')
  for (const amount of [1400,1300]) reply(c,'offer',amount,String(amount))
  assert.equal(c.counters,2)
  assert.equal(c.stage,'readback')
  assert.ok(!JSON.stringify(c.turns).includes('1200'))
  reply(c,'yes')
  assert.ok(eligibility(c,brief))
  assert.ok(eligibility(c,{...brief,ceiling:0},c.expires))
  assert.throws(()=>book({brief},c,c.proof))
})

test('booking requires a current proof and an explicit matching vendor decision',()=>{
  const c=open()
  const run={brief}
  reply(c,'offer',1000,'1000')
  reply(c,'yes')
  assert.equal(c.stage,'counter')
  reply(c,'firm',1000,'1000 final')
  assert.equal(c.stage,'readback')
  reply(c,'yes')
  assert.throws(()=>book(run,c,c.proof-1))
  book(run,c,c.proof)
  book(run,c,c.proof)
  assert.equal(run.booking.status,'pending')
  assert.throws(()=>decide(run,{...c,id:1},true))
  assert.throws(()=>book(run,{...c,id:1},c.proof))
  decide(run,c,true)
  assert.equal(run.booking.status,'confirmed')
  assert.throws(()=>decide(run,c,false))
})

test('common Hindi readback confirmations and re-booking after expired pending booking work',()=>{
  const c1=open()
  reply(c1,'firm',1050,'1050 fixed')
  assert.equal(c1.stage,'probe')
  reply(c1,'yes')
  assert.equal(c1.stage,'readback')
  reply(c1,'yes',0,'ठीक है')
  assert.equal(c1.stage,'quoted')
  assert.equal(c1.total,1050)

  const c2={id:1,name:'AC2',turns:[],counters:0}
  join(c2,brief)
  reply(c2,'firm',1100,'1100 fixed')
  reply(c2,'yes')
  assert.equal(c2.stage,'readback')
  reply(c2,'yes',1100,'हाँ 1100 पक्का है')
  assert.equal(c2.stage,'quoted')
  assert.equal(c2.total,1100)

  const run={brief}
  book(run,c1,c1.proof)
  run.booking.status='expired'
  book(run,c2,c2.proof)
  assert.equal(run.booking.id,c2.id)
  assert.equal(run.booking.status,'pending')
})

test('stock queries keep the actual answer without a price or scheduling requirement',()=>{
  const b=validateBrief({request:'Do you stock the 2L mixer in white?',goal:'availability'})
  for (const intent of ['available','unavailable']) {
    const call={name:'Supplier',turns:[],counters:0}
    join(call,b)
    negotiate(call,b,{intent},{speaker:call.name,text:intent})
    assert.equal(call.stage,'answered')
    assert.equal(call.availability,intent)
    assert.equal(call.total,undefined)
    assert.throws(()=>book({brief:b},call,call.proof))
  }
})

test('a wholesale quotation accepts no window or budget and never counters',()=>{
  const b=validateBrief({request:'Wholesale price for 80 teak desks',goal:'quote'})
  const call={name:'Factory',turns:[],counters:0}
  join(call,b)
  const now=Date.now()
  for(const [intent,total,text] of [['offer',175000,'175000'],['offer',175000,'175000'],['yes',0,'yes']])
    negotiate(call,b,{intent,total},{speaker:call.name,text},now)
  assert.equal(call.counters,0)
  assert.equal(call.expires,now+1800000)
  assert.equal(eligibility(call,b,now),'')
  assert.throws(()=>book({brief:b},call,call.proof))
})

test('private limits stay out of vendor scope and optional dates remain valid',async()=>{
  const {scope,agentScope,deadline}=await import('../src/quotes/policy.js')
  const b=validateBrief({request:'50 chairs',date:'2099-12-28',goal:'bargain',ceiling:90000})
  assert.ok(Number.isFinite(deadline(b)))
  assert.equal(scope(b),'50 chairs · 2099-12-28')
  assert.ok(!agentScope(b).includes('90000'))
  assert.throws(()=>validateBrief({request:' ',goal:'quote'}))
  assert.throws(()=>validateBrief({request:'tables',goal:'buy'}))
  assert.throws(()=>validateBrief({request:'tables',date:'2099-02-30'}))
  assert.throws(()=>validateBrief({request:'tables',start:'12:00'}))
})

test('scheduled quotes need an agreed time, and a changed time needs fresh confirmation',()=>{
  const call=open()
  const run={brief}
  const turn=(intent,total,text,slot='')=>negotiate(call,brief,
    {intent,total,slot,uncertain:false},{speaker:call.name,text})
  turn('firm',950,'950 final')
  turn('yes',0,'yes')
  assert.equal(call.awaitingTime,true)
  turn('yes',0,'yes')
  assert.throws(()=>book(run,call,call.proof))
  turn('yes',0,'15:00','15:00')
  assert.equal(call.awaitingTime,true)
  turn('yes',0,'11:00','11:00')
  assert.equal(call.stage,'readback')
  assert.match(call.turns.at(-1).text,/11:00/)
  turn('yes',0,'yes','11:15')
  assert.equal(call.stage,'readback')
  assert.match(call.turns.at(-1).text,/11:15/)
  turn('yes',0,'yes')
  book(run,call,call.proof)
  assert.equal(call.slot,'11:15')
})

test('Missing or changed slot blocks a timed phone receipt',async()=>{
  const {reconcile,receipt}=await import('../src/quotes/receipt.js')
  for(const time of ['', '12:45', '13:00','invalid']) {
    const call={phone:true, name:'Vendor',slot:'10:30',finished:Date.now(),turns:[
      {speaker:'Munim',text:'10:30 total 1000?'},{speaker:'Vendor',text:'yes'}]}
    reconcile(call,brief,{confirmed:true,initial:1000,final:1000,acceptTurn:1,earliestSlot:time})
    assert.ok(eligibility(call,brief))
    assert.equal(receipt(call,brief).confirmedWindow,null)
  }
})

test('a revised rate replaces the old price even when the proposed time is outside the window',()=>{
  const call=open()
  const turn=(intent,total,slot)=>negotiate(call,brief,
    {intent,total,slot,uncertain:false},{speaker:call.name,text:slot || 'yes'})
  turn('firm',950)
  turn('yes',0)
  assert.ok(call.awaitingTime)
  turn('firm',1100,'14:00')
  assert.equal(call.total,1100)
  assert.ok(call.awaitingTime)
  turn('yes',0,'11:00')
  assert.match(call.turns.at(-1).text,/11:00.*1100/)
  turn('yes',0)
  assert.equal(eligibility(call,brief),'')
})

test('explicit confirmation repeating the same total advances to readback',()=>{
  const call=open()
  const b={request:'50 chairs',goal:'quote'}
  const turn=(intent,total,text)=>negotiate(call,b,{intent,total,uncertain:false},{speaker:call.name,text})
  turn('firm',50000,'50000 all in')
  turn('yes',50000,'Yes, all charges included in 50000.')
  assert.equal(call.stage,'readback')
  turn('yes',0,'Yes')
  assert.equal(call.stage,'quoted')
})
