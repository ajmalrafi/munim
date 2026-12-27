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
  let report={id,created:Date.now(),request:'Call 98765 43210',goal:'price',status:'Complete',
    calls:[{number:'+919876543210',outcome:'Answered',attemptId:'attempt',attempts:[],
      opening:null,quoted:null,verified:null,detail:'No quote callback received. Check agent tools and tunnel.'}]}
  let writes=0,transcripts=0,traces=0
  const localFetch=globalThis.fetch
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    const u=new URL(url)
    if (u.hostname==='fixture.supabase.co' && opts.method==='POST') {
      report=JSON.parse(opts.body).report
      writes++
      return new Response(null,{status:204})
    }
    assert.equal(opts.method||'GET','GET')
    if (u.hostname==='fixture.supabase.co') return Response.json([{report}])
    if (u.pathname.endsWith('/attempts')) return Response.json({items:[
      {attempt_id:'different',interaction_id:'other'},{attempt_id:'attempt',interaction_id:'example'}]})
    if (u.pathname.endsWith('/traces/example')) {
      traces++
      const event=(event,amount_inr)=>({event_type:'ServerToolEvent.record_quote',input:{args:{event,amount_inr}}})
      return Response.json({interaction_id:'example',turns:[{events:[event('opening',1800),event('all_in',1450)]}]})
    }
    if (u.pathname==='/voices') return Response.json([{id:'private-id',name:'Demo 9876543210'}])
    assert.ok(u.pathname.endsWith('/transcripts/example'))
    transcripts++
    return Response.json({interaction_id:'example',messages:[{role:'user',content:'Call 09876543210'}]})
  })
  const {createServer}=await import('../src/server.js')
  const server=createServer().listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const home=await localFetch('http://127.0.0.1:'+server.address().port+'/')
  assert.equal(home.status,200)
  const html=await home.text()
  assert.doesNotMatch(html,/href="\/signin"|id="signIn(?:Action)?"/)
  assert.match(html,/id="historyButton"/)
  assert.match(html,/id="voiceOutput"/)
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
  const item=await post('history/detail',{id})
  assert.equal(transcripts,0)
  assert.equal(writes,1)
  assert.equal(report.calls[0].number,'+919876543210')
  assert.equal(report.calls[0].interactionId,'example')
  assert.equal(report.calls[0].verified,null)
  assert.equal(item.calls[0].opening,1800)
  const page=await post('history')
  assert.deepEqual(page.items,[item])
  assert.equal(item.calls[0].quoted,1450)
  assert.equal(item.calls[0].number,'+91 XXXXXX3210')
  for (const text of [campaignCard(item),campaignCsv(item)]) assert.ok(text.includes('XXXXXX3210'))
  assert.equal((await post('history/conversation',{id,index:0})).turns[0].speaker,'Vendor')
  assert.equal(traces,1)
  assert.equal(writes,1)
  assert.equal((await post('voices/list')).voices[0].name,'Demo +91 XXXXXX3210')
})
