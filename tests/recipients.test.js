import test from 'node:test'
import assert from 'node:assert/strict'
import {contacts,select} from '../src/sarvam/campaign.js'
import {mobileList,pickMobiles} from '../public/phone.js'
import {typedRequest,requestBrief,needsBudgetReview} from '../public/request.js'
import {agentScope,validateBrief} from '../src/quotes/policy.js'

test('mobile picker only reads selected phones and handles multiple numbers and duplicates',async()=>{
  const choices=await pickMobiles({async select(fields,options) {
    assert.deepEqual(fields,['tel'])
    assert.deepEqual(options,{multiple:true})
    return [{tel:['+91 90000 00000','09000000002']},{tel:['9000000000','bad']}]
  }})
  assert.deepEqual(choices,['+919000000000','+919000000002'])
  assert.deepEqual(mobileList('9000000000\n9000000002'),choices)
  assert.throws(()=>mobileList('9000000000,+919000000000'),/duplicate/)
  assert.throws(()=>mobileList('9000000000,abc'),/valid/)
  assert.throws(()=>mobileList('9000000000,9000000001,9000000002,9000000003,9000000004,9000000005'),/five/)
})

test('one request preserves timing and keeps budget out of vendor scope',()=>{
  const fields=typedRequest('100 samosas in Pune, tomorrow 10:00-13:00, budget ₹1,000 to ₹2,000.','2098-12-31')
  const brief=validateBrief(requestBrief(fields,'bargain'))
  assert.equal(brief.request,'100 samosas in Pune')
  assert.deepEqual([brief.date,brief.start,brief.end,brief.target,brief.ceiling],['2099-01-01','10:00','13:00',1000,2000])
  assert.doesNotMatch(agentScope(brief),/budget|1000|2000/i)
  assert.match(agentScope(brief),/Request: 100 samosas in Pune.*Date: 2099-01-01.*Time window: 10:00–13:00 IST/)
  assert.equal(requestBrief(fields,'quote').target,0)
  assert.equal(requestBrief(fields,'availability').ceiling,0)
  const flexible=typedRequest('100 samosas. Ceiling 2000','2099-01-01')
  assert.deepEqual([flexible.date,flexible.start,flexible.end,flexible.ceiling],['','','',2000])
  assert.equal(requestBrief(flexible,'bargain',3000).target,2000)
  const window=typedRequest('100 samosas tomorrow between 10 am and 1 pm, budget 2000','2099-01-01')
  assert.deepEqual([window.start,window.end,window.ceiling],['10:00','13:00',2000])
  assert.equal(needsBudgetReview(window),false)
  assert.equal(needsBudgetReview(typedRequest('100 samosas budget ₹2k','2099-01-01')),true)
})

test('saved contacts and manually entered recipients share selection limits',()=>{
  const cfg={numbers:['+919000000000'],caller:'+919000000001',single:true}
  const [saved]=contacts(cfg)
  assert.deepEqual(select(cfg,[saved.id]).numbers,cfg.numbers)
  assert.throws(()=>select(cfg,['missing']),/changed/)
  assert.deepEqual(select(cfg,[saved.id,{number:'9000000002'}]).numbers,['+919000000000','+919000000002'])
  assert.throws(()=>select(cfg,[{number:cfg.caller}]),/caller number/)
  cfg.single=false
  assert.throws(()=>select(cfg,[saved.id,{number:'90000-00000'}]),/only be selected once/)
  assert.throws(()=>select(cfg,Array(6).fill(saved.id)),/five/)
  assert.deepEqual(select(cfg,[saved.id,{number:'+91 90000 00002'}]).numbers,
    ['+919000000000','+919000000002'])
})
