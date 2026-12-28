import test from 'node:test'
import assert from 'node:assert/strict'
import * as sarvam from '../src/sarvam/models.js'

function withMockFetch(handler, fn) {
  const prevFetch = globalThis.fetch
  const prevKey = process.env.SARVAM_API_KEY
  process.env.SARVAM_API_KEY = 'test-key'
  globalThis.fetch = async (url, opts) => {
    const res = await handler(String(url), opts)
    return {
      ok: res.status ? res.status < 400 : true,
      status: res.status || 200,
      async json() { return res.body }
    }
  }
  return Promise.resolve().then(fn).finally(() => {
    globalThis.fetch = prevFetch
    if (prevKey === undefined) delete process.env.SARVAM_API_KEY
    else process.env.SARVAM_API_KEY = prevKey
  })
}

test('translation keeps successful turns, deduplicates repeated lines and retries only missing subtitles',async()=>{
  const inputs=[]
  await withMockFetch(async (url,opts)=>{
    const {input}=JSON.parse(opts.body)
    inputs.push(input)
    if (input==='second' && inputs.length===2) return {status:503,body:{}}
    return {body:{translated_text:input+' translated'}}
  },async()=>{
    const turns=[{speaker:'Munim',text:'first'},{speaker:'Vendor',text:'second'},{speaker:'Vendor',text:'first'}]
    const signal=new AbortController().signal
    await sarvam.translateTurns(turns,'en-IN',false,signal)
    assert.equal(turns[1].translationError,true)
    assert.equal(turns[2].translation.text,'first translated')
    await sarvam.translateTurns(turns,'en-IN',false,signal)
    assert.equal(turns[1].translation.text,'second translated')
    assert.deepEqual(inputs,['first','second','second'])
  })
})

test('transcribeRequest uses Dictate first and maps Odia od-IN to or-IN, falling back to Saaras v4 on error', async () => {
  const calls = []
  await withMockFetch(async (url, opts) => {
    calls.push({ url, body: opts.body })
    if (url.endsWith('/v2/dictate')) {
      assert.equal(opts.body.get('language_code'), 'or-IN')
      assert.equal(opts.body.get('mode'), 'codemix')
      return { body: { text: '50 chairs quote needed', transcript: 'fifty chairs quote needed', language_code: 'or-IN', model: 'dictate-v1-2026-11-05' } }
    }
    throw new Error('Unexpected URL ' + url)
  }, async () => {
    const out = await sarvam.transcribeRequest(Buffer.alloc(1200, 1), 'od-IN', 'audio/wav')
    assert.equal(out.text, '50 chairs quote needed')
    assert.equal(out.language, 'od-IN')
    assert.equal(out.engine, 'dictate-v1-2026-11-05')
  })

  // Fallback to Saaras v4 if Dictate returns 503
  await withMockFetch(async (url) => {
    if (url.endsWith('/v2/dictate')) return { status: 503, body: { message: 'busy' } }
    if (url.endsWith('/speech-to-text')) return { body: { transcript: 'मुझे एसी सर्विस चाहिए', language_code: 'hi-IN' } }
    throw new Error('Unexpected URL ' + url)
  }, async () => {
    const out = await sarvam.transcribeRequest(Buffer.alloc(1200, 1), 'hi-IN', 'audio/wav')
    assert.equal(out.engine, 'saaras:v4')
    assert.equal(out.text, 'मुझे एसी सर्विस चाहिए')
  })
})

test('analyzeTurnWithPrism calls /v2/systemone with sarvam-prism and computes hardFloor and feeRisk', async () => {
  await withMockFetch(async (url, opts) => {
    assert.equal(url, 'https://api.sarvam.ai/v2/systemone')
    const payload = JSON.parse(opts.body)
    assert.equal(payload.model, 'sarvam-prism')
    assert.equal(payload.questions.will_budge.type, 'noul')
    assert.equal(payload.questions.hidden_fee_risk.type, 'score')
    assert.equal(payload.questions.stance.type, 'choice')
    return {
      body: {
        answers: {
          will_budge: { type: 'noul', noul: 0.18 },
          hidden_fee_risk: { type: 'score', score: 2.7, legend: { '0': 'none', '1': 'low', '2': 'moderate', '3': 'high' } },
          stance: { type: 'choice', choice: 'firm', probabilities: { firm: 0.89 } }
        }
      }
    }
  }, async () => {
    const res = await sarvam.analyzeTurnWithPrism('Any discount?', 'Final 2500 plus GST extra', 'bargain')
    assert.equal(res.budgeProb, 18)
    assert.equal(res.hardFloor, true)
    assert.equal(res.feeRisk, 'high')
    assert.equal(res.stance, 'firm')
  })
})

test('translateText routes Mayura for core 11 languages and Sarvam-Translate + text-lid for other scheduled languages', async () => {
  await withMockFetch(async (url, opts) => {
    const payload = JSON.parse(opts.body)
    if (url.endsWith('/translate') && payload.model === 'mayura:v1') {
      return { body: { translated_text: 'It will cost 2400 rupees', source_language_code: 'ta-IN' } }
    }
    if (url.endsWith('/text-lid')) return { body: { language_code: 'hi-IN', script_code: 'Deva' } }
    if (url.endsWith('/translate') && payload.model === 'sarvam-translate:v1') {
      assert.equal(payload.mode, 'formal')
      return { body: { translated_text: 'असमिया अनुवाद', source_language_code: 'hi-IN' } }
    }
    throw new Error('Unexpected call ' + url)
  }, async () => {
    const m = await sarvam.translateText('2400 ரூபாய் ஆகும்', 'en-IN', 'auto')
    assert.equal(m.model, 'mayura:v1')
    assert.equal(m.text, 'It will cost 2400 rupees')
    const s = await sarvam.translateText('नमस्ते', 'as-IN', 'auto')
    assert.equal(s.model, 'sarvam-translate:v1')
    assert.equal(s.sourceLanguage, 'hi-IN')
  })
})

test('extractBillDocument submits Document AI sarvam-vision-v1 extract job and runs Clef on images', async () => {
  await withMockFetch(async (url, opts) => {
    if (url.endsWith('/v2/systemone')) {
      const p = JSON.parse(opts.body)
      assert.equal(p.model, 'clef')
      assert.ok(p.images[0].startsWith('data:image/png;base64,'))
      return { body: { answers: { legible: { noul: 0.94 }, has_total: { noul: 0.91 } } } }
    }
    if (url.endsWith('/doc-ai/v1/job/extract')) {
      assert.equal(opts.body.get('model'), 'sarvam-vision-v1')
      return { body: { job_id: 'job_123', status: 'completed' } }
    }
    if (url.endsWith('/doc-ai/v1/job/job_123/results')) {
      return { body: { result: { vendor_name: 'Sharma Cooling', item_summary: 'Split AC service', total_amount_inr: 1800 } } }
    }
    throw new Error('Unexpected URL ' + url)
  }, async () => {
    const out = await sarvam.extractBillDocument(Buffer.from('fake-png-bytes'), 'bill.png', 'image/png', 'en-IN')
    assert.equal(out.model, 'sarvam-vision-v1')
    assert.equal(out.extracted.total_amount_inr, 1800)
    assert.equal(out.clefCheck.legibleProb, 94)
  })
})

test('adviseQuotes calls Token Factory model on /v2/chat/completions and speak routes to Content Studio when voiceId is set', async () => {
  await withMockFetch(async (url, opts) => {
    if (url.endsWith('/v2/chat/completions')) {
      const p = JSON.parse(opts.body)
      assert.equal(p.model, 'gemma4')
      return { body: { choices: [{ message: { content: JSON.stringify({ winner: 'Vendor B', verdict: 'Lowest verified total', risk_note: 'Check GST', next_move: 'Confirm Vendor B' }) } }] } }
    }
    if (url.endsWith('/voices/clone')) {
      assert.ok(opts.body instanceof FormData)
      assert.equal(opts.headers['content-type'],undefined)
      assert.equal(opts.body.get('voice_id'), 'svc-test-123')
      assert.equal(opts.body.get('text'),'Hello')
      assert.equal(opts.body.get('language_code'),'en-IN')
      assert.equal(opts.body.get('output_audio_codec'),'wav')
      assert.equal(opts.body.has('ref_audio'),false)
      return { body: { audio: Buffer.from('RIFFdemo').toString('base64') } }
    }
    throw new Error('Unexpected URL ' + url)
  }, async () => {
    const advice = await sarvam.adviseQuotes({ request: '50 chairs', goal: 'quote' }, [{ name: 'Vendor B', total: 25000, stage: 'quoted' }], null, 'gemma4')
    assert.equal(advice.model, 'gemma4')
    assert.equal(advice.winner, 'Vendor B')
    const wav = await sarvam.speak('Hello', undefined, { voiceId: 'svc-test-123', language: 'en-IN' })
    assert.equal(wav.toString('utf8'), 'RIFFdemo')
  })
})

test('spoken quantity does not authorize scheduling, pricing or a private ceiling',async t=>{
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const body=JSON.parse(opts.body)
    assert.equal(body.reasoning_effort,'none')
    assert.ok(body.max_tokens>=2048)
    const schema=body.response_format.json_schema.schema.properties
    const result={request:'Check the current stock of folding chairs',goal:'availability',persona:'balanced',locality:'',
      start:'10:00',end:'15:00',date:'2099-10-25',target:0,ceiling:80000,clarification:''}
    const fields=Object.fromEntries(Object.keys(schema).map(k=>[k,result[k]??'50']))
    return Response.json({choices:[{message:{content:JSON.stringify(fields)}}]})
  })
  const prior=process.env.SARVAM_API_KEY
  process.env.SARVAM_API_KEY='voice-test-only'
  t.after(()=>{if(prior===undefined)delete process.env.SARVAM_API_KEY;else process.env.SARVAM_API_KEY=prior})
  for (const note of ['Please check how much stock of these 50 chairs is available',
        'पता करो कि कितनी कुर्सियाँ स्टॉक में हैं। मुझे 50 चाहिए।','How much do 50 folding chairs cost?','50 कुर्सियों की कीमत क्या है?']) {
    const b=await sarvam.brief(note,'2026-12-26')
    assert.equal(b.goal,/cost|कीमत/.test(note)?'bargain':'availability')
    assert.deepEqual([b.date,b.start,b.end,b.target,b.ceiling],['','','',0,0])
  }
})

test('availability replies use stock decisions, distinct from quote confirmations',async()=>{
  await withMockFetch(async (url,opts)=>{
    const body=JSON.parse(opts.body)
    const intents=body.response_format.json_schema.schema.properties.intent.enum
    assert.deepEqual(intents,['available','unavailable','decline','unclear'])
    return {body:{choices:[{message:{content:JSON.stringify({intent:'available',uncertain:false})}}]}}
  },async()=>{
    const reply=await sarvam.interpret('Can you supply twenty chairs?','Yes, all twenty.',undefined,'availability')
    assert.equal(reply.intent,'available')
  })
})

test('unclear fees stay separate from the order price and require evidence',async()=>{
  const replies=[
    ['हाँ, लेकिन डिलीवरी 500 रुपये अलग है।','डिलीवरी 500 रुपये अलग','other',500],
    ['GST கூடுதலாக செலுத்த வேண்டும்.','GST கூடுதலாக','GST',0],
    ['18% GST extra','18% GST extra','GST',0],
    ['Only five chairs available','delivery extra','none',0]
  ]
  for (const [text,evidence,fee,feeAmount] of replies) {
    await withMockFetch(async(url,opts)=>{
      const schema=JSON.parse(opts.body).response_format.json_schema.schema.properties
      const facts=schema.intent
        ? {intent:'yes',total:9000,uncertain:true,fee:'none',feeAmount:0,slot:''}
        : {fee:fee==='none'?'other':fee,feeAmount:0,evidence}
      return {body:{choices:[{message:{content:JSON.stringify(facts)}}]}}
    },async()=>{
      const answer=await sarvam.interpret('9000 all inclusive?',text)
      assert.equal(answer.total,0)
      assert.equal(answer.uncertain,true)
      assert.equal(answer.fee,fee)
      assert.equal(answer.feeAmount,feeAmount)
    })
  }
})

test('a truncated vendor response gets one conversational retry and cannot confirm a quote',async()=>{
  const models=[]
  await withMockFetch(async(url,opts)=>{
    models.push(JSON.parse(opts.body).model)
    return {body:{choices:[{finish_reason:'length',message:{content:'{"intent":"yes"'}}]}}
  },async()=>{
    await assert.rejects(sarvam.interpret('All inclusive?','Yes'),/cut the answer short/)
    assert.deepEqual(models,['sarvam-105b','sarvam-105b-conversations'])
  })
})

test('BUILTIN_VOICES, safeSpeaker, createClonedVoice and deleteClonedVoice work cleanly', async () => {
  assert.deepEqual(sarvam.BUILTIN_VOICES.map(v => v.id), ['shubh', 'priya'])
  assert.equal(sarvam.safeSpeaker('priya'), 'priya')
  assert.equal(sarvam.safeSpeaker('shubh'), 'shubh')
  assert.equal(sarvam.safeSpeaker('unknown'), 'shubh')

  await withMockFetch(async (url, opts) => {
    if (url.endsWith('/text-to-speech')) {
      const p = JSON.parse(opts.body)
      assert.equal(p.speaker, 'priya')
      return { body: { audios: [Buffer.from('RIFFpriya').toString('base64')] } }
    }
    if (url.endsWith('/voices/create')) {
      assert.equal(opts.body.get('name'), 'Ajmal Voice')
      assert.equal(opts.body.get('language'), 'hi-IN')
      assert.equal(opts.body.get('remove_background_noise'), 'true')
      return { body: { voice_id: 'svc-abc-123', name: 'Ajmal Voice', language: 'hi-IN' } }
    }
    if (url.endsWith('/voices/delete/svc-abc-123')) {
      assert.equal(opts.method, 'DELETE')
      return { status: 204, body: null }
    }
    throw new Error('Unexpected URL ' + url)
  }, async () => {
    const wav = await sarvam.speak('Namaste', undefined, { speaker: 'priya', language: 'hi-IN' })
    assert.equal(wav.toString('utf8'), 'RIFFpriya')
    const created = await sarvam.createClonedVoice(Buffer.alloc(1000, 1), 'Ajmal Voice', 'hi-IN', 'audio/wav')
    assert.equal(created.id, 'svc-abc-123')
    assert.equal(created.name, 'Ajmal Voice')
    assert.equal(created.language, 'hi-IN')
    const deleted = await sarvam.deleteClonedVoice('svc-abc-123')
    assert.deepEqual(deleted, { ok: true, id: 'svc-abc-123' })
  })
  await assert.rejects(sarvam.deleteClonedVoice('../bad'), /Invalid voice ID/)
})
