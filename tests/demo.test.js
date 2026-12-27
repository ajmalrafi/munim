import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {campaignCard,campaignCsv} from '../public/history.js'

test('public demo shows masked campaign data and saved voice names',async t=>{
  Object.assign(process.env,{
    RENDER:'true',MUNIM_ADMIN_PASSWORD:randomUUID(),VOICE_ENABLE_CALLS:'false',
    SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_fixture',
    SARVAM_API_KEY:'fixture',VOICE_KEY:'fixture',VOICE_ORG:'org',VOICE_WORKSPACE:'ws',VOICE_AGENT:'agent'
  })
  const id=randomUUID()
  const report={id,created:Date.now(),request:'Call 98765 43210',goal:'price',status:'Complete',
    calls:[{number:'+919876543210',outcome:'Answered',attemptId:'attempt',attempts:[],
      interactionId:'example',quoted:1450}]}
  const localFetch=globalThis.fetch
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(opts.method||'GET','GET')
    const u=new URL(url)
    if (u.hostname==='fixture.supabase.co') return Response.json([{report}])
    if (u.pathname==='/voices') return Response.json([{id:'private-id',name:'Demo 9876543210'}])
    assert.ok(u.pathname.endsWith('/transcripts/example'))
    return Response.json({interaction_id:'example',messages:[{role:'user',content:'Call 09876543210'}]})
  })
  const {createServer}=await import('../src/server.js')
  const server=createServer().listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  async function post(path,data={}) {
    const res=await localFetch('http://127.0.0.1:'+server.address().port+'/'+path,{
      method:'POST',headers:{'X-Munim':'browser','Content-Type':'application/json'},body:JSON.stringify(data)
    })
    assert.equal(res.status,200,path)
    const body=await res.text()
    assert.doesNotMatch(body,/98765|private-id|example/)
    assert.ok(body.includes('XXXXXX3210'))
    return JSON.parse(body)
  }
  const page=await post('history')
  const item=await post('history/detail',{id})
  assert.deepEqual(page.items,[item])
  assert.equal(item.calls[0].quoted,1450)
  assert.equal(item.calls[0].number,'+91 XXXXXX3210')
  for (const text of [campaignCard(item),campaignCsv(item)]) assert.ok(text.includes('XXXXXX3210'))
  assert.equal((await post('history/conversation',{id,index:0})).turns[0].speaker,'Vendor')
  assert.equal((await post('voices/list')).voices[0].name,'Demo +91 XXXXXX3210')
})
