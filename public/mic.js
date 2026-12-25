// Record a short push-to-talk turn, then resample in the browser for Saaras.
export async function capture(onLimit) {
  if (!navigator.mediaDevices?.getUserMedia) throw Error('Microphone needs localhost or HTTPS.')
  const context=new AudioContext()
  let stream
  try {
    await context.resume()
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,channelCount:1}})
    const recorder=new MediaRecorder(stream)
    const parts=[]
    recorder.ondataavailable=e=>parts.push(e.data)
    recorder.start()
    const timer=setTimeout(onLimit,24000)
    return async function finish() {
      clearTimeout(timer)
      try {
        const stopped=new Promise(resolve=>{recorder.onstop=resolve})
        recorder.stop()
        stream.getTracks().forEach(track=>track.stop())
        await stopped
        const source=await context.decodeAudioData(await new Blob(parts).arrayBuffer())
        const offline=new OfflineAudioContext(1,Math.ceil(source.duration*16000),16000)
        const node=offline.createBufferSource()
        node.buffer=source
        node.connect(offline.destination)
        node.start()
        const result=await offline.startRendering()
        return toWav(result.getChannelData(0))
      } finally {
        await context.close()
      }
    }
  } catch (err) {
    stream?.getTracks().forEach(track=>track.stop())
    await context.close()
    throw err
  }
}

function toWav(samples) {
  const bytes=new ArrayBuffer(44+samples.length*2)
  const view=new DataView(bytes)
  function label(i,str) {
    for (const char of str) view.setUint8(i++,char.charCodeAt(0))
  }
  label(0,'RIFF')
  view.setUint32(4,bytes.byteLength-8,true)
  label(8,'WAVEfmt ')
  view.setUint32(16,16,true)
  view.setUint16(20,1,true)
  view.setUint16(22,1,true)
  view.setUint32(24,16000,true)
  view.setUint32(28,32000,true)
  view.setUint16(32,2,true)
  view.setUint16(34,16,true)
  label(36,'data')
  view.setUint32(40,samples.length*2,true)
  samples.forEach((s,i)=>view.setInt16(44+i*2,Math.max(-1,Math.min(1,s))*32767,true))
  return new Blob([bytes],{type:'audio/wav'})
}
