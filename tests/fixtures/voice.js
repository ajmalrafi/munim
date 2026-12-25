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

globalThis.fetch=async (url,{body})=>{
  const path=new URL(url).pathname
  if (path==='/speech-to-text' || path==='/v2/dictate') {
    const wav=Buffer.from(await body.get('file').arrayBuffer())
    assert.equal(wav.toString('ascii',0,4),'RIFF')
    assert.equal(wav.readUInt32LE(24),16000)
    if (path==='/v2/dictate') {
      const fields={locality:'Pune',date:'2099-12-28',start:'10:00',end:'13:00',
        target:900,ceiling:1200,units:1,gasCheck:false,clarification:''}
      return Response.json({text:'Pune AC service',output:{text:JSON.stringify(fields)}})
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
  const facts=Array.isArray(input) ?
    {initial:1000,final:1000,confirmed:true,dropTurn:-1,earliestSlot:'10:30',
      visiting:0,gst:0,parts:0,other:0,voicemail:false} :
    {intent:input.reply==='हाँ'?'yes':'firm',total:input.reply==='हाँ'?0:1000,
      uncertain:false,fee:'none',feeAmount:0,slot:'10:30'}
  return Response.json({choices:[{message:{content:JSON.stringify(facts)}}]})
}
