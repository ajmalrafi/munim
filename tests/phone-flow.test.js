import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp,rm,writeFile,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// No network outside loopback. Exercise the actual request handlers with
// synthetic Sarvam responses, including a callback during the outbound POST.
test('speech to registered single call, counter and ceiling with no live services',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'munim-report-'))
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:25}))
  Object.assign(process.env,{
    MUNIM_HISTORY_DIR:join(dir,'history'),SUPABASE_URL:'',SUPABASE_SECRET_KEY:'',
    SARVAM_API_KEY:'mock',VOICE_KEY:'mock',VOICE_ORG:'org',VOICE_WORKSPACE:'ws',
    VOICE_AGENT:'Munim-AC-Te-test',VOICE_AGENT_VERSION:'2',VOICE_DIAL_MODE:'single',VOICE_ENABLE_CALLS:'true',
    MUNIM_ADMIN_PASSWORD:randomUUID(),MUNIM_PUBLIC_CALLS:'true',
    VOICE_CALLBACK_PORT:'0',VOICE_CALLBACK_ORIGIN:'https://callback.invalid',
    VOICE_TOOL_SECRET:'x'.repeat(36),VOICE_CONNECTION_ID:'line',
    VOICE_CALLER_NUMBER:'+911111111111',VOICE_TEST_NUMBERS:''
  })
  const {createServer}=await import('../src/server.js')
  const server=createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const localFetch=globalThis.fetch
  async function post(path,data,token='') {
    const audio=Buffer.isBuffer(data)
    const authorization=path.startsWith('/voice/')?token:''
    const result=await localFetch(base+path,{method:'POST',
      headers:{'Content-Type':audio?'audio/wav':'application/json','X-Munim':'browser',Authorization:authorization,
        'X-Munim-Session':authorization?'':token},
      body:audio?data:JSON.stringify(data)})
    return result.json()
  }
  const transcript='Negotiate for 100 samosas in Pune. Desired range is between ₹1,000 and ₹2,000. Highest you can go is 2000.'
  let connected=false, dials=0, scope, request, variables, interpretations=0
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const {origin,pathname}=new URL(url)
    if (origin==='https://callback.invalid') {
      assert.equal(opts.headers.Authorization,undefined)
      if (!connected) throw Error('DNS failure')
      return localFetch(base+pathname,opts)
    }
    if (pathname==='/v2/dictate') return Response.json({text:transcript,language_code:'en-IN'})
    if (pathname==='/translate') return Response.json({translated_text:'Translated '+JSON.parse(opts.body).input})
    if (pathname==='/v2/chat/completions') {
      if (readHistory) {
        const payload=JSON.parse(opts.body)
        const input=JSON.parse(payload.messages.at(-1).content)
        assert.equal(input.vendors[0].final_inr,null)
        assert.equal(input.vendors[0].last_reported_inr,2500)
        assert.doesNotMatch(JSON.stringify(input),/9000000000/)
        return Response.json({choices:[{message:{content:JSON.stringify({winner:'Vendor A',verdict:'Review the total',risk_note:'Unverified',next_move:'Ask again'})}}]})
      }
      const fields={request:'100 samosas',goal:'quote',persona:'polite',locality:'Pune',
        date:'',start:'',end:'',target:0,ceiling:0,clarification:'',timingEvidence:'',priceEvidence:''}
      interpretations++
      const source=JSON.parse(JSON.parse(opts.body).messages.at(-1).content)
      if (source==='Which one?') Object.assign(fields,{request:'',clarification:'What should I ask for?'})
      if (source==='Private price') fields.request='100 samosas within 2000 rupees'
      if (source==='Unavailable') return new Response(null,{status:503})
      return Response.json({choices:[{message:{content:JSON.stringify(fields)}}]})
    }
    if (pathname.endsWith('/attempts') && dials===2) return Response.json({items:[
      {attempt_id:'second-example',connectivity_status:'busy',end_datetime:'2026-12-27T12:33:00Z'}
    ]})
    if (pathname.endsWith('/attempts')) return Response.json({items:readHistory?
      [{attempt_id:'example',interaction_id:'fixture/test'}]:[]})
    if (pathname.endsWith('/transcripts/fixture%2Ftest')) return Response.json({interaction_id:'fixture/test',
      messages:[{role:'system',content:'hidden'},{role:'user',content:'Offer'},{role:'assistant',content:'Thanks'}]})
    assert.equal(pathname,'/api/outbounds/v1/orgs/org/workspaces/ws/outbounds')
    dials++
    request=JSON.parse(opts.body)
    variables=request.app_config.agent_variables
    scope=variables.job_scope
    return Response.json({attempt_id:dials===2?'second-example':'example'})
  })
  let readHistory=false
  const guest=await (await localFetch(base+'/config')).json()
  assert.equal(guest.guest,true)
  assert.equal(guest.publicCalls,true)
  assert.equal(guest.configured,true)
  assert.equal(guest.phone.dialingAllowed,true)
  assert.deepEqual(guest.phone.contacts,[])
  assert.equal((await localFetch(base+'/signin')).status,401)
  const wav=Buffer.alloc(1200)
  wav.write('RIFF')
  const {text}=await post('/transcribe?lang=unknown',wav)
  assert.equal(text,transcript)
  const {fields,reviewId}=await post('/brief',{text,language:'hi-IN'})
  assert.ok(reviewId)
  assert.deepEqual([fields.goal,fields.target,fields.ceiling,fields.persona,fields.locality],
    ['bargain',1000,2000,'polite','Pune'])
  for (const [text,goal,target,ceiling] of [
    ['صرف دستیابی چیک کریں، قیمت مت پوچھیں','availability',0,0],
    ['سو سموسوں کے لیے مول بھاؤ کریں','bargain',0,0],
    ['صرف قیمت پوچھیں، مول بھاؤ نہ کریں','quote',0,0],
    ['Get the best price from each vendor for 100 samosas','bargain',0,0],
    ['Get the best price for 100 samosas without bargaining','quote',0,0],
    ['Sirf stock check karo','availability',0,0],
    ['Rate poochna, bargain mat karna','quote',0,0],
    ['I need 100 chairs for a walima. Please find out the rate.','bargain',0,0],
    ['सिर्फ रेट पूछो','quote',0,0],
    ['सौ कुर्सियों का रेट पता करो','bargain',0,0],
    ['Just check the price for 100 chairs','quote',0,0],
    ['Negotiate for 100 samosas. Budget 1000 to 2500. Hard cap 2000.','bargain',1000,2000],
    ['100 समोसे, मोलभाव करना, बजट 1000 से 2000','bargain',1000,2000],
    ['Quote only for 100 samosas. Desired range 1000 to 2000.','quote',0,2000],
    ['Check stock only for 100 samosas. Budget 1000 to 2000.','availability',0,0],
    ['Negotiate for 100 samosas. Highest you can go is 2000.','bargain',0,2000],
    ['Negotiate for a maximum 100 samosas.','bargain',0,0],
    ['Negotiate for 100 samosas. Price range 10 to 20 per piece.','bargain',0,0]
  ]) {
    const {fields:b}=await post('/brief',{text})
    assert.deepEqual([b.goal,b.target,b.ceiling],[goal,target,ceiling],text)
  }
  const cfg=async()=> (await (await localFetch(base+'/config')).json()).phone
  process.env.VOICE_AGENT_VERSION='1'
  assert.match((await cfg()).missing.join(' '),/AC service/)
  process.env.VOICE_AGENT_VERSION='2'
  const {contacts,missing}=await cfg()
  assert.deepEqual(contacts,[])
  assert.deepEqual(missing,[])
  const payload={phone:true,live:true,approved:true,reviewId,brief:fields,contacts:[{number:'90000 00000'}]}
  assert.match((await post('/start',{...payload,contacts:['saved']})).error,/own recipient/)
  assert.match((await post('/start',{...payload,phone:false})).error,/manual replies/)
  const unclear=await post('/brief',{text:'Which one?'})
  assert.equal(unclear.reviewId,null)
  assert.match(unclear.fields.clarification,/What should/)
  assert.match((await post('/start',{...payload,reviewId:unclear.reviewId})).error,/review.*AI/i)
  assert.match((await post('/brief',{text:'Private price'})).error,/private budget/)
  assert.ok((await post('/brief',{text:'Unavailable'})).error)
  const beforeCalls=interpretations
  assert.match((await post('/start',{...payload,reviewId:undefined})).error,/review.*AI/i)
  for (const edit of [{request:'Raw request with private budget'},{ceiling:3000},{locality:'Other town'},{requestLanguage:'en'}]) {
    assert.match((await post('/start',{...payload,brief:{...fields,...edit}})).error,/changed after AI review/)
  }
  assert.equal(dials,0)
  assert.match((await post('/start',{...payload,contacts:[]})).error,/recipients/)
  assert.match((await post('/start',{...payload,contacts:[{number:'123'}]})).error,/valid Indian/)
  assert.match((await post('/start',{...payload,approved:false})).error,/consent/)
  assert.match((await post('/start',payload)).error,/Callback check failed/)
  assert.equal(dials,0)
  connected=true
  assert.equal((await post('/phone/check',{})).single,true)
  // A file in place of the storage directory simulates a failed initial write.
  await writeFile(process.env.MUNIM_HISTORY_DIR,'unavailable')
  assert.match((await post('/start',payload)).error,/Cannot save campaign history/)
  await unlink(process.env.MUNIM_HISTORY_DIR)
  assert.equal(dials,0)
  const {owner,error}=await post('/start',payload)
  assert.ok(owner,error)
  assert.equal(dials,1)
  assert.equal(interpretations,beforeCalls)
  assert.equal(request.user_config.user_phone_number,'+919000000000')
  assert.deepEqual((await cfg()).contacts,[])
  assert.doesNotMatch(scope,/9000000000/)
  assert.equal(request.app_config.app_version,2)
  assert.equal(request.app_config.app_overrides.initial_language_name,'Hindi')
  assert.match(request.app_config.app_overrides.initial_bot_message,/नमस्ते.*रिकॉर्ड/)
  assert.doesNotMatch(request.app_config.app_overrides.initial_bot_message,/AC service|samosa/i)
  assert.deepEqual(Object.keys(variables).sort(),['dial_ref','job_scope'])
  assert.match(scope,/^Negotiate.*polite.*Request: 100 samosas.*Location: Pune/)
  assert.doesNotMatch(scope,/Date:|Time window:/)
  assert.doesNotMatch(scope,/2000|1000|without bargaining/)
  const args={dial_ref:variables.dial_ref,interaction_id:'fixture',revision:0}
  const tool=(name,data)=>post('/voice/'+name,{...args,...data},'Bearer '+process.env.VOICE_TOOL_SECRET)
  async function price(event,amount_inr,firm=false) {
    const result=await tool('record_quote',{event,amount_inr,firm,slot_ist:'',share_price:false})
    args.revision=result.revision
    return result.action
  }
  assert.equal(await price('opening',2500),'probe')
  assert.equal(await price('all_in',2500),'compare')
  assert.deepEqual(await tool('get_lowest_live_quote',{}),{action:'ask_target',revision:2,amount_inr:1000})
  assert.equal(await price('all_in',2500,true),'stop')
  await post('/delete',{},owner)
  let row
  for (let i=0;i<30;i++) {
    row=(await post('/history',{})).items[0]
    if (row?.calls[0].detail==='Above limit') break
    await new Promise(resolve=>setTimeout(resolve,10))
  }
  assert.equal(row.request,'100 samosas')
  const detail=await post('/history/detail',{id:row.id,offset:20})
  assert.deepEqual(detail,row)
  assert.match((await post('/history/detail',{id:'unknown'})).error,/Refresh/)
  assert.equal(row.calls[0].number,'+91 XXXXXX0000')
  assert.equal(row.calls[0].quoted,2500)
  assert.equal(row.calls[0].verified,null)
  assert.equal(row.calls[0].detail,'Above limit')
  assert.doesNotMatch(JSON.stringify(row),/dial_ref|owner|VOICE_TOOL_SECRET/)
  assert.match((await post('/state',{},owner)).error,/expired/)
  assert.match((await post('/history/conversation',{id:'unknown',index:0})).error,/Refresh/)
  readHistory=true
  const conversation=await post('/history/conversation',{id:row.id,index:0,interactionId:'ignored'})
  assert.deepEqual(conversation.turns,[{speaker:'Vendor',text:'Offer'},{speaker:'Munim',text:'Thanks'}])
  const translated=await post('/history/translate',{id:row.id,index:0,target:'hi-IN'})
  assert.deepEqual(translated.turns.map(t=>t.translation.text),['Translated Offer','Translated Thanks'])
  const advice=await post('/history/advise',{id:row.id,model:'gemma4'})
  assert.equal(advice.winner,'No verified offer')
  assert.equal(advice.verdict,'Review the total')
  const practice=await post('/start',{live:false,brief:{request:'100 samosas',goal:'bargain'}})
  const vendor=(await post('/state',{},practice.owner)).calls[0].token
  await post('/join',{consent:true},vendor)
  await post('/reply',{index:1,intent:'offer',total:1700,text:'My price is 1700'},vendor)
  const view=await post('/translate',{target:'hi-IN'},practice.owner)
  const turns=view.calls[0].turns
  assert.deepEqual(turns.map(t=>t.speaker),['Munim','Vendor A','Munim'])
  for (const turn of turns) assert.equal(turn.translation.text,'Translated '+turn.text)
  await post('/delete',{},practice.owner)
  assert.equal(dials,1)
  // A second explicit submission can start immediately without a timed lock.
  assert.equal('cooldown' in await cfg(),false)
  assert.equal('cooldown' in await post('/phone/check',{}),false)
  readHistory=false
  const second=await post('/start',{...payload,contacts:[{number:'90000 00001'}]})
  assert.ok(second.owner,second.error)
  assert.notEqual(second.owner,owner)
  assert.equal(dials,2)
  assert.equal(request.user_config.user_phone_number,'+919000000001')
  // Let the asynchronous history writer finish before removing its directory.
  let saved
  for (let i=0;i<50;i++) {
    saved=(await post('/history',{})).items.find(item=>item.calls[0].number==='+91 XXXXXX0001')
    if (saved?.status==='Complete') break
    await new Promise(resolve=>setTimeout(resolve,10))
  }
  assert.equal(saved?.status,'Complete')
  assert.equal(saved.calls[0].outcome,'Busy')
})
