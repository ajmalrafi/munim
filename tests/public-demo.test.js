import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'

test('public Render demo processes documents and voices while deletion requires the owner',async t=>{
  const password=randomUUID()
  Object.assign(process.env,{
    RENDER:'true',RENDER_EXTERNAL_HOSTNAME:'fixture.onrender.com',MUNIM_ADMIN_PASSWORD:password,
    MUNIM_PUBLIC_CALLS:'true',VOICE_ENABLE_CALLS:'false',SARVAM_API_KEY:'fixture',
    SUPABASE_URL:'',SUPABASE_SECRET_KEY:''
  })
  const {createServer}=await import('../src/server.js')
  const server=createServer().listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const localFetch=globalThis.fetch,base='http://127.0.0.1:'+server.address().port
  const post=(path,data,type='application/json',authorization='')=>localFetch(base+path,{
    method:'POST',headers:{'Content-Type':type,'X-Munim':'browser',authorization},
    body:type==='application/json'?JSON.stringify(data):data
  })
  const voice={id:'provider-id',name:'Demo voice',language:'en-IN'}
  let deleted=false
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const {pathname}=new URL(url)
    switch(pathname) {
      case '/voices/create': return Response.json({status:'success',data:{voice_id:voice.id,status:'saved'}},{status:201})
      case '/voices': return Response.json({status:'success',data:{voices:[voice]}})
      case '/voices/clone':
        assert.ok(options.body instanceof FormData)
        assert.equal(options.body.get('voice_id'),voice.id)
        assert.equal(options.body.get('text'),'Sample')
        return Response.json({audio_b64:'UklGRg=='})
      case '/text-to-speech': return Response.json({audios:['UklGRg==']})
      case '/voices/delete/provider-id':
        assert.equal(options.method,'DELETE')
        deleted=true
        return Response.json({ok:true})
      case '/doc-ai/v1/job/extract': return Response.json({job_id:'doc',status:'completed'})
      case '/doc-ai/v1/job/doc/results': return Response.json({result:{total_amount_inr:1800}})
      default: throw Error('Unexpected mock request '+pathname)
    }
  })
  const pdf=await post('/document?name=quote.pdf',Buffer.alloc(1200),'application/pdf')
  assert.equal((await pdf.json()).extracted.total_amount_inr,1800)
  const sample=Buffer.alloc(1200)
  sample.write('RIFF')
  assert.equal((await post('/voices/create',sample,'audio/wav')).status,400)
  const created=await (await post('/voices/create?consent=true&name=Demo%20voice&lang=en-IN',sample,'audio/wav')).json()
  assert.ok(created.id)
  assert.notEqual(created.id,voice.id)
  const list=await (await post('/voices/list',{})).json()
  assert.deepEqual(list.voices,[created])
  for (const voiceId of ['',created.id]) {
    const preview=await post('/voices/preview',{voiceId,text:'Sample'})
    assert.equal(preview.headers.get('content-type'),'audio/wav')
    assert.equal(await preview.text(),'RIFF')
  }
  const {owner}=await (await post('/start',{brief:{request:'100 samosas',goal:'bargain'},
    anchor:{total:1800},voiceId:created.id})).json()
  assert.ok(owner)
  assert.equal((await localFetch(base+'/signin')).status,401)
  assert.equal((await post('/voices/delete',{id:created.id})).status,401)
  assert.equal((await post('/voices/delete',{id:voice.id})).status,401)
  assert.equal(deleted,false)
  const auth='Basic '+Buffer.from('munim:'+password).toString('base64')
  assert.equal((await post('/voices/delete',{id:voice.id},'application/json',auth)).status,200)
  assert.equal(deleted,true)
  assert.equal((await post('/voices/preview',{voiceId:created.id})).status,400)
})
