// Loaded exclusively in the browser test child process. No connections to Sarvam.
import assert from 'node:assert/strict'
import {Buffer} from 'node:buffer'

const audio=Buffer.alloc(3244)
audio.write('RIFF')
audio.writeUInt32LE(audio.length-8,4)
audio.write('WAVEfmt ',8)
audio.writeUInt32LE(16,16)
audio.writeUInt16LE(1,20)
audio.writeUInt16LE(1,22)
audio.writeUInt32LE(16000,24)
audio.writeUInt32LE(32000,28)
audio.writeUInt16LE(2,32)
audio.writeUInt16LE(16,34)
audio.write('data',36)
audio.writeUInt32LE(audio.length-44,40)

const clonedVoices=[]

globalThis.fetch=async (url,{method='GET',body})=>{
  const path=new URL(url).pathname
  if (path==='/voices' && method==='GET') {
    return Response.json({voices:clonedVoices})
  }
  if (path==='/voices/create' && method==='POST') {
    const name=body.get('name')||'Cloned voice'
    const language=body.get('language')||'hi-IN'
    const entry={id:'svc-demo-'+(clonedVoices.length+1),name,language}
    clonedVoices.unshift(entry)
    return Response.json({voice_id:entry.id,name:entry.name,language:entry.language})
  }
  if (path.startsWith('/voices/delete/') && method==='DELETE') {
    const id=decodeURIComponent(path.slice('/voices/delete/'.length))
    const idx=clonedVoices.findIndex(v=>v.id===id)
    if (idx>=0) clonedVoices.splice(idx,1)
    return new Response(null,{status:204})
  }
  if (path==='/voices/clone' && method==='POST') {
    return Response.json({audio:audio.toString('base64')})
  }
  if (path==='/speech-to-text' || path==='/v2/dictate') {
    assert.equal(body.get('language_code'),path==='/v2/dictate'?'auto':'unknown')
    const wav=Buffer.from(await body.get('file').arrayBuffer())
    assert.equal(wav.toString('ascii',0,4),'RIFF')
    assert.equal(wav.readUInt32LE(24),16000)
    if (body.get('file').name==='brief.wav') {
      return Response.json({transcript:'எனக்கு ஐம்பது நாற்காலிகளுக்கு மொத்த விலை வேண்டும்'})
    }
    return Response.json({transcript:'एक हज़ार रुपये final'})
  }
  const data=JSON.parse(body)
  if (path==='/text-to-speech') {
    assert.equal(data.language_code,'hi-IN')
    return Response.json({audios:[audio.toString('base64')]})
  }
  assert.equal(path,'/v2/chat/completions')
  const input=JSON.parse(data.messages.at(-1).content)
  if (typeof input==='string') {
    assert.ok(input.includes('நாற்காலி'))
    const fields={request:'Wholesale quotation for 50 chairs',goal:'quote',persona:'balanced',locality:'',date:'',start:'',end:'',
      target:0,ceiling:0,clarification:'',timingEvidence:'',priceEvidence:''}
    return Response.json({choices:[{message:{content:JSON.stringify(fields)}}]})
  }
  const facts=Array.isArray(input)||input.dialogue ?
    {initial:1000,final:1000,confirmed:true,acceptTurn:5,dropTurn:-1,earliestSlot:'10:30',
      visiting:0,gst:0,parts:0,other:0,voicemail:false} :
    {intent:input.reply==='हाँ'?'yes':'firm',total:input.reply==='हाँ'?0:1000,
      uncertain:false,fee:'none',feeAmount:0,slot:'10:30'}
  return Response.json({choices:[{message:{content:JSON.stringify(facts)}}]})
}
