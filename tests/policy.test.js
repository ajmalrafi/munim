import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateBrief,join,negotiate,eligibility,book,decide} from '../src/quotes/policy.js'

const brief=validateBrief({locality:'Indiranagar',date:'2099-12-28',start:'10:00',end:'13:00',target:1000,ceiling:1200})
function open() {
  const call={id:0,name:'AC',turns:[],counters:0}
  join(call,brief)
  return call
}

function reply(call,intent,total=0,text='हाँ',uncertain=false) {
  negotiate(call,brief,{intent,total,uncertain},{speaker:'AC',text,time:Date.now()})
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
