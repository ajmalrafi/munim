import {configured,speak,transcribe,interpret} from '../src/sarvam/models.js'

if (!configured()) {
  console.error('SARVAM_API_KEY missing. Add it to the server .env file.')
  process.exitCode=1
} else {
  const wav=await speak('इस पूरे काम का फाइनल रेट एक हज़ार रुपये है। सब शामिल है।')
  if (wav.toString('ascii',0,4)!=='RIFF') throw Error('Expected WAV playback.')
  console.log('Speech synthesis OK')
  const reply=await transcribe(wav)
  console.log('Test transcription:',reply)
  const result=await interpret('एक split AC की wet service का tax और travel समेत total कितना होगा?',reply)
  if (result.uncertain || result.total!==1000 || !['offer','firm'].includes(result.intent)) {
    throw Error('Expected a clear ₹1,000 total from the test utterance.')
  }
  console.log('Speech recognition and quote interpretation OK')
}
