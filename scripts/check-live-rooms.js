// Explicit, metered API test. Uses fictional vendor rooms and never submits a campaign.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from '../src/server.js'
import {configured, speak} from '../src/sarvam/models.js'

assert.ok(configured(), 'Configure SARVAM_API_KEY before running the live test.')
const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port

async function post(path, data, token='') {
  const audio = Buffer.isBuffer(data)
  const response = await fetch(base + path, {
    method:'POST',
    headers:{'X-Munim':'browser', Authorization:token, 'Content-Type':audio?'audio/wav':'application/json'},
    body:audio ? data : JSON.stringify(data)
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}

async function scenario(goal, language, messages, total) {
  const brief = {goal, request:'10 office chairs including GST and delivery to Pune'}
  if (goal==='bargain') brief.target=8000
  const {owner}=await post('/start',{live:true,phone:false,brief})
  try {
    const {calls}=await post('/state',{},owner)
    const token=calls[0].token
    let [call]=(await post('/join',{consent:true},token)).calls
    for (const [i,text] of messages.entries()) {
      const index=call.turns.length
      const audio=i===0 && language
      const payload=audio ? await speak(text,undefined,{language}) : {index,text}
      const result=await post(audio?'/reply?index='+index:'/reply',payload,token)
      call=result.calls[0]
      console.log(goal,call.stage,call.total,call.turns[index].text,call.turns[index].translation?.text)
    }
    if (goal==='availability') {
      assert.equal(call.availability,'available')
    } else {
      assert.equal(call.stage,'quoted')
      assert.equal(call.reason,'')
      assert.equal(call.total,total)
      assert.ok(call.prism)
      if (goal==='bargain') {
        const {advice}=await post('/advise',{model:'gemma4'},owner)
        console.log('Advisor:',advice.winner,advice.verdict)
        assert.match(advice.winner,/Vendor A/i)
      }
    }
    assert.equal(call.receipt.analysis,'Sarvam 105B')
  } finally {
    await post('/delete',{},owner)
  }
}

const cases = {
  bargain:['hi-IN',['दस कुर्सियों का कुल नौ हजार रुपये होगा।','हाँ','सब मिलाकर आठ हजार रुपये फाइनल है।','हाँ'],8000],
  quote:['ta-IN',['பத்து நாற்காலிகளுக்கும் மொத்தம் ஒன்பதாயிரம் ரூபாய்.','ஆம்','ஆம்'],9000],
  availability:['ml-IN',['അതെ, പത്ത് കസേരകളും സ്റ്റോക്കിൽ ഉണ്ട്. പുണെയിലേക്ക് ഡെലിവറി ചെയ്യാം.']]
}
try {
  if (process.argv[2]) assert.ok(Object.hasOwn(cases,process.argv[2]),'Choose bargain, quote or availability.')
  for (const [goal,args] of Object.entries(cases)) {
    if (process.argv[2] && process.argv[2]!==goal) continue
    try {
      await scenario(goal,...args)
      console.log('PASS',goal)
    } catch (err) {
      console.error('FAIL',goal,err.message)
      process.exitCode=1
    }
  }
} finally {
  server.close()
}
