import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {checkRender} from '../scripts/check-render.js'

test('one Render process protects the dashboard, handles tools and blocks outbound calls',async t=>{
  const secret=randomUUID(),password=randomUUID()
  const origin='https://fixture.onrender.com'
  Object.assign(process.env,{
    RENDER:'true',RENDER_EXTERNAL_HOSTNAME:'fixture.onrender.com',
    SUPABASE_URL:'',SUPABASE_SECRET_KEY:'',
    MUNIM_ADMIN_PASSWORD:password,VOICE_TOOL_SECRET:secret,
    VOICE_CALLBACK_ORIGIN:'https://old.invalid',VOICE_CALLBACK_PORT:'4175',
    VOICE_DIAL_MODE:'single',VOICE_TEST_NUMBERS:'+919000000000',
    VOICE_AGENT:'fixture',VOICE_AGENT_VERSION:'4',VOICE_ORG:'org',VOICE_WORKSPACE:'ws',
    VOICE_CALLER_NUMBER:'',VOICE_CONNECTION_ID:'',VOICE_CONNECTION:'line',
    VOICE_CALLER_ID:'+911111111111',VOICE_KEY:'fixture',SARVAM_API_KEY:'fixture',
    VOICE_ENABLE_CALLS:'',MUNIM_PUBLIC_CALLS:'false'
  })
  const {startServer}=await import('../src/server.js')
  const {main,servers}=startServer(0,'127.0.0.1')
  await once(main,'listening')
  t.after(()=>servers.forEach(server=>server.close()))
  assert.equal(servers.length,1)
  const local='http://127.0.0.1:'+main.address().port
  const realFetch=globalThis.fetch
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const u=new URL(url)
    assert.equal(u.origin,origin)
    return realFetch(local+u.pathname,options)
  })
  await checkRender(origin,secret)
  await assert.rejects(checkRender(origin,randomUUID()),/VOICE_TOOL_SECRET/)
  const auth='Basic '+Buffer.from('munim:'+password).toString('base64')
  const post=(path,data={},authorization=auth,session='')=>realFetch(local+path,{
    method:'POST',body:JSON.stringify(data),headers:{
      'X-Munim':'browser','Content-Type':'application/json',authorization,'X-Munim-Session':session
    }
  })
  assert.equal((await post('/transcribe',{},'')).status,401)
  for (const path of ['/start','/voices/create','/voices/delete','/history/translate','/history/advise'])
    assert.equal((await post(path,{},'')).status,401)
  assert.doesNotMatch(await (await post('/history',{},'')).text(),/SUPABASE/)
  for (const path of ['/campaigns','/campaigns/'+randomUUID()]) {
    assert.equal((await realFetch(local+path)).status,200)
    const page=await realFetch(local+path,{headers:{authorization:auth}})
    assert.equal(page.status,200)
    assert.match(page.headers.get('content-type'),/text\/html/)
    assert.equal(page.headers.get('cache-control'),'no-store')
    assert.match(await page.text(),/<section id="campaignHistory"/)
  }
  assert.match((await (await post('/history')).json()).error,/SUPABASE_URL/)
  assert.equal((await post('/start',{},'Bearer '+secret)).status,401)
  assert.equal((await post('/voice/record_quote')).status,401)
  for (const name of ['record_quote','get_lowest_live_quote']) {
    const result=await post('/voice/'+name,{dial_ref:randomUUID()},'Bearer '+secret)
    assert.equal((await result.json()).action,'stop')
  }
  const config=await (await realFetch(local+'/config',{headers:{authorization:auth}})).json()
  assert.equal(config.phone.dialingAllowed,false)
  assert.deepEqual(config.phone.missing,[])
  assert.ok(!JSON.stringify(config).includes(secret))
  assert.equal((await (await post('/phone/check')).json()).single,true)
  const brief={request:'100 samosas',goal:'bargain',target:1000,ceiling:2000}
  const blocked=await post('/start',{brief,phone:true,approved:true,live:true,contacts:[config.phone.contacts[0].id]})
  assert.match((await blocked.json()).error,/disabled/)
  const {owner}=await (await post('/start',{brief})).json()
  assert.ok(owner)
  assert.equal((await (await post('/state',{},auth,owner)).json()).brief.target,1000)
  assert.equal((await post('/delete',{},auth,owner)).status,200)
})
