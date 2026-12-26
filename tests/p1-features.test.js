import test from 'node:test'
import assert from 'node:assert/strict'
import {validateBrief, agentScope, join, negotiate} from '../src/quotes/policy.js'
import * as sarvam from '../src/sarvam/models.js'

function withMockFetch(handler, fn) {
  const prevFetch = globalThis.fetch
  const prevKey = process.env.SARVAM_API_KEY
  process.env.SARVAM_API_KEY = 'test-key-p1'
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

test('P1.1 Document AI bill anchor arms agentScope and TTS-friendly Hinglish counter-offers without ₹ symbol', () => {
  const brief = validateBrief({
    request: 'Split AC servicing for 2 units',
    goal: 'bargain',
    persona: 'desi_uncle',
    locality: 'Patna',
    anchor: {
      vendor: 'Sharma Cooling',
      summary: '2 Split AC wet service',
      total: 1800,
      items: [{ name: 'Wet service', quantity: '2', price_inr: 1800 }]
    }
  })
  assert.equal(brief.anchor.total, 1800)
  assert.equal(brief.persona, 'desi_uncle')
  assert.match(agentScope(brief), /Past invoice benchmark: ₹1,800 all-inclusive/)

  const call = { id: 0, name: 'Vendor A', turns: [], counters: 0 }
  join(call, brief)
  negotiate(call, brief, { intent: 'offer', total: 2500, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, { speaker: 'Vendor A', text: '2500 lagega', time: 1 })
  assert.equal(call.stage, 'probe')
  negotiate(call, brief, { intent: 'yes', total: 0, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, { speaker: 'Vendor A', text: 'Haan sab included hai', time: 2 })
  assert.equal(call.stage, 'counter')
  const counterMsg = call.turns.at(-1).text
  assert.match(counterMsg, /1800 rupay/)
  assert.equal(counterMsg.includes('₹'), false)
  assert.match(counterMsg, /Seedha 1800 rupay final batao/i)
})

test('Live browser cross-call leverage cites lowest verified peer quote in persona tone', () => {
  const brief = validateBrief({
    request: '50 teak chairs',
    goal: 'bargain',
    persona: 'polite'
  })
  const call = { id: 1, name: 'Vendor B', turns: [], counters: 0 }
  join(call, brief)
  negotiate(call, brief, { intent: 'offer', total: 25000, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, { speaker: 'Vendor B', text: '25000', time: 1 })
  negotiate(call, brief, { intent: 'yes', total: 0, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, { speaker: 'Vendor B', text: 'Haan', time: 2 }, Date.now(), 21000)
  assert.equal(call.stage, 'counter')
  const counterMsg = call.turns.at(-1).text
  assert.match(counterMsg, /21000 rupay/)
  assert.match(counterMsg, /ek aur vendor/i)
})

test('P1.2 Sarvam Prism hard-floor guard stops counter-offers and moves straight to readback', () => {
  const brief = validateBrief({
    request: '50 plastic chairs for wedding',
    goal: 'bargain',
    target: 12000
  })
  const call = { id: 1, name: 'Vendor B', turns: [], counters: 0 }
  join(call, brief)
  negotiate(call, brief, { intent: 'offer', total: 15000, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, { speaker: 'Vendor B', text: '15000 total', time: 1 })
  assert.equal(call.stage, 'probe')
  negotiate(call, brief, { intent: 'yes', total: 0, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, {
    speaker: 'Vendor B',
    text: 'Haan 15000 final hai isse kam bilkul nahi hoga',
    time: 2,
    prism: { model: 'sarvam-prism', budgeProb: 18, hardFloor: true, feeRisk: 'none', stance: 'firm', latencyMs: 42 }
  })
  assert.equal(call.floorStopped, true)
  assert.equal(call.stage, 'readback')
  assert.equal(call.counters, 0)
})

test('P1.2 Sarvam Prism high hidden-fee risk triggers one extra fee verification probe without looping', () => {
  const brief = validateBrief({
    request: 'Deep home cleaning 3BHK',
    goal: 'bargain',
    target: 3500
  })
  const call = { id: 2, name: 'Vendor C', turns: [], counters: 0 }
  join(call, brief)
  negotiate(call, brief, { intent: 'offer', total: 4200, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, { speaker: 'Vendor C', text: '4200 rupees', time: 1 })
  assert.equal(call.stage, 'probe')
  negotiate(call, brief, { intent: 'yes', total: 0, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, {
    speaker: 'Vendor C',
    text: 'Haan ho jayega',
    time: 2,
    prism: { model: 'sarvam-prism', budgeProb: 65, hardFloor: false, feeRisk: 'high', stance: 'hesitant', latencyMs: 44 }
  })
  assert.equal(call.prismProbed, true)
  assert.equal(call.stage, 'probe')
  assert.match(call.turns.at(-1).text, /GST/)

  negotiate(call, brief, { intent: 'yes', total: 0, uncertain: false, fee: 'none', feeAmount: 0, slot: '' }, {
    speaker: 'Vendor C',
    text: 'Haan GST sab included hai',
    time: 3,
    prism: { model: 'sarvam-prism', budgeProb: 62, hardFloor: false, feeRisk: 'low', stance: 'flexible', latencyMs: 41 }
  })
  assert.equal(call.stage, 'counter')
})

test('P1.3 Live Regional Subtitles translate Kannada, Tamil, Telugu, and Marathi via Mayura with source/target metadata', async () => {
  const samples = [
    ['kn-IN', 'ಎರಡು ಸಾವಿರ ರೂಪಾಯಿ ಆಗುತ್ತದೆ', 'It will cost two thousand rupees'],
    ['ta-IN', 'இரண்டாயிரம் ரூபாய் ஆகும்', 'It will be two thousand rupees'],
    ['te-IN', 'రెండు వేల రూపాయలు అవుతుంది', 'It will cost two thousand rupees'],
    ['mr-IN', 'दोन हजार रुपये लागतील', 'It will take two thousand rupees']
  ]
  await withMockFetch(async (url, opts) => {
    assert.equal(url, 'https://api.sarvam.ai/translate')
    const body = JSON.parse(opts.body)
    assert.equal(body.model, 'mayura:v1')
    assert.equal(body.mode, 'modern-colloquial')
    const match = samples.find(([, text]) => text === body.input)
    return { body: { translated_text: match[2], source_language_code: match[0] } }
  }, async () => {
    for (const [lang, nativeText, expected] of samples) {
      const tr = await sarvam.translateText(nativeText, 'en-IN', 'auto')
      assert.equal(tr.model, 'mayura:v1')
      assert.equal(tr.sourceLanguage, lang)
      assert.equal(tr.targetLanguage, 'en-IN')
      assert.equal(tr.text, expected)
    }
  })
})
