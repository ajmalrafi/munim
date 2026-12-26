// Record a push-to-talk turn, stream live audio bar levels for the UI visualizer,
// and resample to 16 kHz mono WAV for Saaras (falling back to native container if needed).
export async function capture(onLimit, stopAfterSpeech=false, onLevel=null) {
  if (!navigator.mediaDevices?.getUserMedia) throw Error('Microphone needs localhost or HTTPS.')
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  const context = new AudioCtx()
  let stream, raf=0
  try {
    await context.resume()
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
    })
    const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      .find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t))
    const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream)
    const parts = []
    recorder.ondataavailable = e => { if (e.data && e.data.size > 0) parts.push(e.data) }
    recorder.start(250)
    const timer = setTimeout(onLimit, 24000)

    let meter
    if (stopAfterSpeech || onLevel) {
      const analyser = context.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.72
      context.createMediaStreamSource(stream).connect(analyser)
      if (stopAfterSpeech) {
        // Only auto-finish after sustained speech followed by 3s of silence.
        const samples = new Float32Array(analyser.fftSize)
        let voiced = 0, lastVoice = 0
        meter = setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          const power = samples.reduce((sum, x) => sum + x * x, 0) / samples.length
          if (power > 0.00015) {
            voiced++
            lastVoice = performance.now()
          } else if (voiced >= 5 && performance.now() - lastVoice >= 3000) {
            clearInterval(meter)
            onLimit()
          }
        }, 100)
      }
      if (onLevel) {
        const freq = new Uint8Array(analyser.frequencyBinCount)
        const time = new Float32Array(analyser.fftSize)
        const bars = 21
        let phase = 0
        const step = () => {
          analyser.getByteFrequencyData(freq)
          analyser.getFloatTimeDomainData(time)
          let sumSq = 0
          for (let i = 0; i < time.length; i++) sumSq += time[i] * time[i]
          const rms = Math.min(1, Math.sqrt(sumSq / time.length) * 6.5)
          phase += 0.18 + rms * 0.28
          const levels = new Array(bars)
          const mid = (bars - 1) / 2
          for (let i = 0; i < bars; i++) {
            const dist = Math.abs(i - mid) / mid
            const bin = Math.min(freq.length - 1, Math.floor(2 + dist * 34))
            const spectral = freq[bin] / 255
            const flow = 0.55 + 0.45 * Math.sin(phase - i * 0.48)
            const envelope = 1 - dist * 0.42
            const energy = Math.max(rms * 0.85, spectral)
            levels[i] = Math.min(1, Math.max(0.08, (0.08 + energy * 1.15 * flow) * envelope))
          }
          onLevel(levels)
          raf = requestAnimationFrame(step)
        }
        raf = requestAnimationFrame(step)
      }
    }

    return async function finish() {
      clearTimeout(timer)
      clearInterval(meter)
      if (raf) cancelAnimationFrame(raf)
      if (onLevel) onLevel(null)
      try {
        if (recorder.state !== 'inactive') {
          const stopped = new Promise(resolve => { recorder.onstop = resolve })
          recorder.stop()
          await stopped
        }
        const rawType = (recorder.mimeType || preferred || 'audio/webm').split(';')[0]
        const rawBlob = new Blob(parts, { type: rawType })
        if (rawBlob.size < 200) throw Error('No audio captured. Check your microphone and try again.')
        try {
          const source = await context.decodeAudioData(await rawBlob.arrayBuffer())
          const frames = Math.max(1, Math.ceil(source.duration * 16000))
          const offline = new OfflineAudioContext(1, frames, 16000)
          const node = offline.createBufferSource()
          node.buffer = source
          node.connect(offline.destination)
          node.start()
          const result = await offline.startRendering()
          return toWav(result.getChannelData(0))
        } catch {
          // Sarvam Saaras v4 natively accepts webm, mp4, and ogg containers as fallback.
          return rawBlob
        }
      } finally {
        stream.getTracks().forEach(track => track.stop())
        await context.close().catch(() => {})
      }
    }
  } catch (err) {
    if (raf) cancelAnimationFrame(raf)
    if (onLevel) onLevel(null)
    stream?.getTracks().forEach(track => track.stop())
    await context.close().catch(() => {})
    if (err.name === 'NotAllowedError') throw Error('Allow microphone access in your browser, then press Speak request again.')
    if (err.name === 'NotFoundError') throw Error('No microphone found. Check your input device.')
    throw err
  }
}

function toWav(samples) {
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  function label(i, str) {
    for (const char of str) view.setUint8(i++, char.charCodeAt(0))
  }
  label(0, 'RIFF')
  view.setUint32(4, bytes.byteLength - 8, true)
  label(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  label(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true))
  return new Blob([bytes], { type: 'audio/wav' })
}
