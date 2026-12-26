import {configured,speak,transcribe,interpret,analyzeTurnWithPrism,translateText} from '../src/sarvam/models.js'

if (!configured()) {
  console.error('SARVAM_API_KEY missing. Add it to the server .env file.')
  process.exitCode=1
} else {
  const wav=await speak('इस पूरे काम का फाइनल रेट एक हज़ार रुपये है। सब शामिल है।')
  if (wav.toString('ascii',0,4)!=='RIFF') throw Error('Expected WAV playback.')
  console.log('1/5 Bulbul v3 TTS OK')

  const reply=await transcribe(wav)
  console.log('2/5 Saaras v4 STT OK:', reply)

  const [result, prism, sub] = await Promise.all([
    interpret('एक split AC की wet service का tax और travel समेत total कितना होगा?', reply),
    analyzeTurnWithPrism('कोई discount हो सकता है?', reply, 'bargain'),
    translateText(reply, 'en-IN', 'auto')
  ])
  if (result.uncertain || result.total!==1000 || !['offer','firm'].includes(result.intent)) {
    throw Error('Expected a clear ₹1,000 total from the test utterance.')
  }
  console.log('3/5 Sarvam 105B Quote Interpretation OK')
  console.log(`4/5 Sarvam Prism OK (${prism.latencyMs}ms · ${prism.budgeProb}% budge · feeRisk=${prism.feeRisk})`)
  console.log(`5/5 Mayura Translate OK (${sub.model}):`, sub.text)
}
