import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import record from '../munim-voice-hooks/api/record_quote.js'

test('hosted webhook signs only the selected event and never forwards Bearer credentials',async t=>{
  const key=randomUUID()
  process.env.VOICE_TOOL_SECRET=key
  process.env.MUNIM_BACKEND='https://fixture.trycloudflare.com'
  const {signedEvent}=await import('../src/sarvam/tools.js')
  const body={dial_ref:randomUUID(),interaction_id:'test',revision:0,event:'opening',amount_inr:2500}
  const headers={authorization:'Bearer '+key,'content-type':'application/json'}
  let calls=0
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls++
    assert.equal(opts.redirect,'error')
    const path=new URL(url).pathname
    assert.equal(path,'/voice/record_quote')
    const signed=Object.fromEntries(new Headers(opts.headers))
    assert.equal(signed.authorization,undefined)
    assert.ok(!JSON.stringify(opts).includes(key))
    assert.ok(signedEvent(signed,path,body))
    assert.ok(!signedEvent(signed,path,{...body,amount_inr:500}))
    assert.ok(!signedEvent(signed,'/voice/get_lowest_live_quote',body))
    return Response.json({action:'probe',revision:1,amount_inr:0,internal:'private'})
  })
  const res={setHeader(){},status(n){this.code=n;return this},end(){return this.code},json(v){return v}}
  assert.equal(await record({method:'POST',headers:{},body},res),401)
  assert.deepEqual(await record({method:'POST',headers,body},res),{action:'probe',revision:1,amount_inr:0})
  assert.equal(calls,1)
})
