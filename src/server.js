import {maskMobiles} from '../public/phone.js'
import {requestLanguage,requestBrief,typedRequest,needsBudgetReview} from '../public/request.js'
import {localeFiles} from '../public/languages.js'
import * as hooks from './sarvam/tools.js'
import * as voice from './sarvam/campaign.js'
import {historyStore,trackHistory,report} from './history.js'
import {priceRecovery} from './price-recovery.js'
import {receipt,reconcile} from './quotes/receipt.js'
import http from 'node:http'
import {readFileSync} from 'node:fs'
import {randomUUID,timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import * as sarvam from './sarvam/models.js'
import {active, todayIST, validateBrief, scope, join, negotiate, eligibility, book, decide, endCall, isBareYes} from './quotes/policy.js'

const sessions = new Map()
// Keep only the structured interpretation for the review step. A client may
// change the goal and attach a benchmark, but cannot replace the vendor text.
const reviews=new Map()
function review(result,today) {
  const {text,fields}=result
  const local=typedRequest(text,today)
  if (fields.goal!=='availability' && local.ceiling)
    fields.ceiling=Math.min(local.ceiling,fields.ceiling||local.ceiling)
  if (fields.goal==='bargain' && local.target) fields.target=local.target
  fields.requestLanguage=requestLanguage(text,result.language)
  if (fields.clarification?.trim()) return {...result,reviewId:null}
  const brief=requestBrief(fields,fields.goal)
  validateBrief(brief)
  if (needsBudgetReview(brief)) throw Error('The vendor message may contain your private budget. Reword the request and review it again.')
  if (reviews.size>=256) reviews.delete(reviews.keys().next().value)
  const reviewId=randomUUID()
  reviews.set(reviewId,{fields,today,expires:Date.now()+30*60000})
  return {...result,reviewId}
}

function reviewedPhoneBrief(brief,extras) {
  const saved=reviews.get(extras.reviewId)
  if (!saved || saved.expires<=Date.now() || saved.today!==todayIST())
    throw Error('Review the request with AI again before calling.')
  const expected=requestBrief(saved.fields,brief?.goal,extras.anchor?.total)
  if (Object.keys(expected).some(key=>brief?.[key]!==expected[key]))
    throw Error('The request changed after AI review. Review it again before calling.')
  return expected
}
const staticAssets = [
  'languages.js','i18n.js',...localeFiles,
  'index.html','app.js','style.css','mic.js','phone.js','request.js','history.js',
  'manifest.webmanifest','sw.js',
  'icon.svg','microphone.svg','icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'
]
const files = new Map(staticAssets.map(name=>
  ['/'+name, readFileSync(new URL('../public/'+name,import.meta.url))]))
function staticMime(path) {
  if (path.endsWith('.json')) return 'application/json'
  if (path.endsWith('.js')) return 'text/javascript'
  if (path.endsWith('.css')) return 'text/css'
  if (path.endsWith('.webmanifest')) return 'application/manifest+json'
  if (path.endsWith('.svg')) return 'image/svg+xml'
  if (path.endsWith('.png')) return 'image/png'
  return 'text/html'
}
const vendors = ['Vendor A','Vendor B','Vendor C','Vendor D','Vendor E']
const port = Number(sarvam.setting('PORT') || 4173)
const host = sarvam.setting('HOST') || (process.env.PORT ? '0.0.0.0' : '127.0.0.1')
const render = process.env.RENDER==='true' || Boolean(process.env.RENDER_EXTERNAL_HOSTNAME)
const renderHost = process.env.RENDER_EXTERNAL_HOSTNAME
const history=historyStore({render,url:sarvam.setting('SUPABASE_URL'),key:sarvam.setting('SUPABASE_SECRET_KEY'),
  dir:process.env.MUNIM_HISTORY_DIR})
const prices=priceRecovery(history,id=>[...sessions.values()].some(({run})=>run.historyId===id && !run.historyComplete))
const monitoring=run=>run.calls.some(c=>c.stage==='dialing'||c.priceRetries>0)
const password = sarvam.setting('MUNIM_ADMIN_PASSWORD') || ''
const publicCalls = sarvam.setting('MUNIM_PUBLIC_CALLS')==='true'
const privateDashboard = render || publicCalls || Boolean(password)
const publicActions=new Set(['/transcribe','/brief','/phone/check','/start','/state','/delete',
  '/document','/voices/create','/voices/preview','/history/translate','/history/advise',
  '/translate','/advise','/stop','/book','/join','/leave','/share-price','/reply','/decision'])
// Public selections use opaque references, separate from the provider IDs used for deletion.
const voiceRefs=new Map()
function voiceRef(id) {
  if (!voiceRefs.has(id)) voiceRefs.set(id,randomUUID())
  return voiceRefs.get(id)
}
function selectedVoiceId(value,guest) {
  if (!value) return ''
  if (guest) {
    for (const [id,ref] of voiceRefs) if (ref===value) return id
    throw Error('Refresh the voice list and select a voice again.')
  }
  if (typeof value!=='string' || !/^[A-Za-z0-9_-]{1,120}$/.test(value)) throw Error('Invalid voice ID.')
  return value
}
const dialingAllowed = sarvam.setting('VOICE_ENABLE_CALLS')==='true' ||
  (!render && sarvam.setting('VOICE_ENABLE_CALLS')!=='false')
const callbackPort = render ? 0 : Number(sarvam.setting('VOICE_CALLBACK_PORT') || 0)
const callbackOrigin = render ? (renderHost ? 'https://'+renderHost : '') : sarvam.setting('VOICE_CALLBACK_ORIGIN') || ''
const pendingProbes = new Map()
const audioTypes = new Set(['audio/wav','audio/webm','audio/ogg','audio/mp4','audio/mpeg'])
const docTypes = new Set(['application/pdf','image/png','image/jpeg','image/webp'])

function phoneSetup() {
  const {missing,config}=voice.setup()
  if (!hooks.ready()) missing.push('VOICE_TOOL_SECRET (32+ characters)')
  if (!/^https:\/\/[\w.-]+(?::\d+)?\/?$/.test(callbackOrigin)) missing.push('VOICE_CALLBACK_ORIGIN (HTTPS)')
  if (!sarvam.configured()) missing.push('SARVAM_API_KEY for transcript review')
  return {missing,config}
}

function signedIn(req) {
  if (!privateDashboard) return true
  if (password.length<20) return false
  const expected=Buffer.from('Basic '+Buffer.from('munim:'+password).toString('base64'))
  const supplied=Buffer.from(req.headers.authorization||'')
  return supplied.length===expected.length && timingSafeEqual(supplied,expected)
}

function dashboardAccess(req,res) {
  if (signedIn(req)) return true
  if (password.length<20) {
    res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8'})
    res.end('Set MUNIM_ADMIN_PASSWORD to at least 20 characters and restart.')
    return false
  }
  res.writeHead(401,{'WWW-Authenticate':'Basic realm="Munim", charset="UTF-8"','Content-Type':'application/json'})
  res.end(JSON.stringify({error:'Sign in to Munim.'}))
  return false
}

function requirePhone() {
  const {config,missing}=phoneSetup()
  if (!config || missing.length) throw Error('Check '+missing.join(', '))
  return config
}

// A generic "stop" from another process proves nothing about this run's
// in-memory dial references. Check both routes without sending a credential.
async function preflight(config,signal) {
  const result=await voice.check(config,signal)
  for (const name of ['record_quote','get_lowest_live_quote']) {
    const path='/voice/'+name
    const challenge=randomUUID()
    const proof=randomUUID()
    pendingProbes.set(challenge,{path,proof})
    try {
      const res=await fetch(new URL(path,callbackOrigin),{
        headers:{'X-Munim-Probe':challenge},redirect:'error',signal:AbortSignal.timeout(6000)
      })
      if (!res.ok || (await res.json()).proof!==proof) throw Error()
    } catch {
      throw Error('Callback check failed for '+path+'. Verify the public HTTPS address reaches this Munim server.')
    } finally {pendingProbes.delete(challenge)}
  }
  return result
}

async function start(brief,live,phone,approved,selection,extras={}) {
  if (phone && !dialingAllowed) throw Error('Outbound calls are disabled on this server.')
  if (phone && (!live || !approved)) throw Error('Confirm consent before placing real calls.')
  const config=phone && voice.select(requirePhone(),selection)
  if (phone) brief=reviewedPhoneBrief(brief,extras)
  brief=validateBrief({...brief,anchor:extras.anchor||null,count:phone?config.numbers.length:3})
  if (live && !sarvam.configured()) throw Error('Add the Sarvam key first.')
  if (sessions.size >= 160) throw Error('Session capacity reached. Restart the demo to clear it.')
  const owner = randomUUID()
  const calls = vendors.slice(0,brief.count).map((name,id)=>({
    name:phone?voice.phoneLabel(config.numbers[id]):name,id,phone,token:phone?undefined:randomUUID(),turns:[],stage:phone?'dialing':'invited',counters:0,created:Date.now()
  }))
  const usedModels = new Set()
  if (Array.isArray(extras.usedModels)) for (const m of extras.usedModels) if (typeof m==='string') usedModels.add(m)
  if (phone) usedModels.add('voice-agents')
  const run = {
    owner,calls,brief,live,phone,config,publicRun:extras.publicRun===true,
    advisorModel:sarvam.safeAdvisorModel(extras.advisorModel||'gemma4'),
    voiceId:typeof extras.voiceId==='string'?extras.voiceId.trim().slice(0,120):'',
    voiceSpeaker:sarvam.safeSpeaker(extras.voiceSpeaker||'shubh'),
    anchor:brief.anchor||null,
    subtitleLang:typeof extras.subtitleLang==='string'?extras.subtitleLang:'en-IN',
    usedModels,
    advice:null,
    signal:AbortSignal.timeout(7200000),created:Date.now()
  }
  if (run.anchor) usedModels.add('document-ai')
  if (run.voiceId) usedModels.add('content-studio')
  if (phone) {
    for (const c of calls) c.remoteId=randomUUID()
    try {
      await preflight(config,run.signal)
      trackHistory(run,history)
      if (!await run.capture()) throw Error('Cannot save campaign history. Check database settings. No call submitted.')
    } catch (err) {
      throw Error('Phone check failed before submission. '+err.message)
    }
    hooks.register(run)
    try {await voice.launch(run,config)}
    catch (err) {
      // A timed-out POST can still result in a call. Keep callbacks bound
      // briefly but never resubmit the same request.
      run.uncertain=true
      await run.capture()
      setTimeout(()=>hooks.unregister(run),600000).unref()
      throw Error(err.message+' Check Sarvam call logs before retrying.')
    }
    const sync=async()=>{
      if (run.syncing) return
      await voice.sync(run,config)
      const stored=await run.capture()
      if (stored && !monitoring(run) && !run.historyComplete) {
        clearInterval(run.timer)
        run.historyComplete=true
        prices.schedule(report(run))
        if (sessions.get(owner)?.detached) cleanup(run)
      }
    }
    run.timer=setInterval(sync,10000)
    run.timer.unref()
    void run.capture()
    void sync()
  }
  sessions.set(owner,{run})
  for (const call of calls) if (call.token) sessions.set(call.token,{run,call})
  return {owner}
}

function cleanup(run) {
  if (run.phone) {
    hooks.unregister(run)
    run.interrupted=run.calls.some(c=>c.stage==='dialing')
    void run.capture()
  }
  clearInterval(run.timer)
  for (const call of run.calls) {
    call.controller?.abort()
    sessions.delete(call.token)
  }
  sessions.delete(run.owner)
}

function expire(run) {
  const now = Date.now()
  for (const c of run.calls) {
    if (c.stage==='invited' && now-c.created>30*60000) endCall(c,'No answer')
    if (active.includes(c.stage) && now-c.consent>10*60000) {
      c.controller?.abort()
      endCall(c,'Session timed out')
    }
    if (c.stage==='quoted' && c.expires<=now && run.booking?.id===c.id && run.booking.status==='pending') {
      run.booking.status='expired'
    }
  }
}

const sweepTimer = setInterval(()=>{
  for (const [id,item] of reviews) if (item.expires<=Date.now()) reviews.delete(id)
  for (const {run,call} of sessions.values()) {
    if (call) continue
    if (Date.now()-run.created>2*3600000) cleanup(run)
    else expire(run)
  }
},15000)
sweepTimer.unref()

function bestPeerQuote(run, currentCall) {
  let lowest = Infinity
  for (const peer of run.calls) {
    if (peer === currentCall || !peer.sharePrice || peer.slot!==currentCall.slot) continue
    if (!eligibility(peer, run.brief) && peer.stage === 'quoted' && peer.total > 0) {
      lowest = Math.min(lowest, peer.total)
    }
  }
  return Number.isFinite(lowest) ? lowest : 0
}

function view({run,call}) {
  const {live,brief,booking,calls}=run
  return {live,phone:run.phone,notice:run.historyError?'History update failed. Retrying…':run.notice,brief:call ? undefined : brief,scope:scope(brief),goal:brief.goal,bookable:!run.phone && (!brief.request || !!brief.start && brief.goal!=='availability'),vendor:call?.id,
    booking:!call || booking?.id===call.id ? booking : undefined,
    historyId:run.phone && !call ? run.historyId : undefined,
    advisorModel:run.advisorModel,
    voiceId:run.publicRun && run.voiceId ? voiceRefs.get(run.voiceId) : run.voiceId,
    voiceSpeaker:run.voiceSpeaker||'shubh',
    subtitleLang:run.subtitleLang,
    anchor:call ? undefined : run.anchor,
    advice:call ? undefined : run.advice,
    usedModels:[...run.usedModels],
    calls:(call?[call]:calls).map(c=>({
      id:c.id,name:c.name,token:call ? undefined : c.token,stage:c.stage,availability:c.availability,
      receipt:receipt(c,brief),progress:c.stage==='dialing'?c.progress:undefined,retries:c.retries,
      opening:c.opening??c.liveQuote?.opening??c.reported?.opening,total:c.total??c.closing??c.liveQuote?.amount??c.reported?.quoted,
      awaitingTime:!!c.awaitingTime,sharePrice:!!c.sharePrice,slot:c.slot||c.liveQuote?.slot||'',
      expires:c.expires,proof:c.proof,vendorPriceVerified:c.vendorPriceVerified,prism:c.prism,floorStopped:!!c.floorStopped,
      busy:!!c.controller,reason:eligibility(c,brief),
      turns:c.turns.map(({speaker,text,time,prism,translation,roman,translationError})=>({speaker,text,time,prism,translation,roman,translationError}))
    }))}
}

async function bodyOf(req) {
  const contentType=req.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
  const isDoc = docTypes.has(contentType)
  const isAudio = audioTypes.has(contentType)
  const limit = isDoc ? 10000000 : isAudio ? 5000000 : 16384
  let length=0
  const chunks=[]
  for await(const part of req) {
    length+=part.length
    if (length>limit) throw Error(isDoc ? 'File too large. Keep bills under 10 MB.' : isAudio ? 'Clip too long. Keep turns under 25 seconds.' : 'Message too long.')
    chunks.push(part)
  }
  const bytes=Buffer.concat(chunks)
  if (isDoc) {
    if (bytes.length<100) throw Error('Uploaded document is empty.')
    return {file:bytes, mimeType:contentType}
  }
  if (isAudio) {
    if (contentType==='audio/wav' && bytes.toString('ascii',0,4)!=='RIFF') throw Error('Invalid WAV recording.')
    if (bytes.length<500) throw Error('Please speak a little longer.')
    return {audio:bytes, mimeType:contentType}
  }
  if (!bytes.length) return {}
  let parsed
  try { parsed = JSON.parse(bytes) }
  catch { throw Error('Malformed JSON request.') }
  if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) throw Error('Expected a JSON object.')
  return parsed
}

async function analyze(c,brief,run) {
  try {
    reconcile(c,brief,await sarvam.review(c.turns,brief))
    c.reviewStatus='Sarvam 105B'
    run?.usedModels.add('sarvam-105b')
  } catch {
    c.reviewStatus='Policy only · review unavailable'
  }
}

async function respond(run,c,data) {
  if (!active.includes(c.stage) || c.controller || data.index!==c.turns.length)
    throw Error('Turn changed. Refresh the conversation.')
  c.controller=new AbortController()
  const {signal}=c.controller
  try {
    let {audio,mimeType,text,intent,total}=data
    if (audio) {
      text=await sarvam.transcribe(audio,signal,'turn.wav','unknown',mimeType)
      run.usedModels.add('saaras:v4')
    }
    if (typeof text!=='string' || !text.trim() || text.length>600) throw Error('Enter a short reply.')
    if (!run.live && run.brief.goal!=='availability' && ['available','unavailable'].includes(intent))
      throw Error('Enter a price for this request.')
    if (!run.live && run.brief.goal==='availability' && !['available','unavailable','decline','unclear'].includes(intent))
      throw Error('Choose an availability response.')
    const lastPrompt = c.turns.at(-1).text
    let facts, prism = null
    // A bare yes is meaningful only after an explicit price probe or a full readback.
    const directYes = run.live && c.total && !c.awaitingTime && ['probe','readback'].includes(c.stage) &&
      isBareYes(text)
    if (directYes) {
      facts={intent:'yes',total:0,uncertain:false}
    } else if (run.live) {
      const [interpResult, prismResult] = await Promise.all([
        sarvam.interpret(lastPrompt,text,signal,run.brief.goal),
        sarvam.analyzeTurnWithPrism(lastPrompt,text,run.brief.goal,signal).catch(()=>null)
      ])
      facts = interpResult
      prism = prismResult
      run.usedModels.add('sarvam-105b')
      if (prism) {
        c.prism = prism
        run.usedModels.add('sarvam-prism')
      }
    } else {
      if (c.awaitingTime && data.slot) {
        intent='yes'
        total=0
        text=data.slot+' IST'
      }
      facts = {intent,total,slot:data.slot,uncertain:intent==='unclear'}
    }
    expire(run)
    if (signal.aborted) throw Error('Call ended.')
    // Transient speech only — raw audio is never stored as a call recording.
    const turn = {speaker:c.name,text,time:Date.now(),prism}
    negotiate(c,run.brief,facts,turn,Date.now(),bestPeerQuote(run,c))
    // P1 Live Regional Subtitles via Mayura / Sarvam-Translate (fast race up to 2.5s so subtitles appear immediately)
    const subTarget = run.subtitleLang || 'en-IN'
    if (run.live && (/[^\x00-\x7F]/.test(text) || subTarget !== 'en-IN')) {
      const subPromise = sarvam.translateText(text, subTarget, 'auto', run.signal).then(tr => {
        if (tr.text && tr.text.trim().toLowerCase() !== text.trim().toLowerCase()) {
          turn.translation = tr
          run.usedModels.add(tr.model || 'mayura:v1')
        }
      }).catch(()=>{})
      await Promise.race([subPromise, new Promise(r => setTimeout(r, 2500))])
    }
    if (run.live && !active.includes(c.stage)) await analyze(c,run.brief,run)
  } finally {
    delete c.controller
  }
}


function maskedReport(value) {
  if (typeof value==='string') return maskMobiles(value)
  if (Array.isArray(value)) return value.map(maskedReport)
  if (!value || typeof value!=='object') return value
  return Object.fromEntries(Object.entries(value).map(([key,v])=>
    [key,key==='id' && value.calls ? v : maskedReport(v)]))
}

async function route(req,res) {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
  const url=new URL(req.url,'http://localhost')
  const path=url.pathname==='/'?'/index.html':url.pathname
  function send(data,type='application/json',extraHeaders={}) {
    for (const [k,v] of Object.entries(extraHeaders)) res.setHeader(k,v)
    res.setHeader('Content-Type',type.startsWith('audio/')||type==='image/png'?type:type+'; charset=utf-8')
    res.end(Buffer.isBuffer(data)?data:JSON.stringify(data))
  }
  if (callbackPort && req.socket.localPort===callbackPort && !path.startsWith('/voice/')) {
    res.writeHead(404)
    return res.end()
  }
  if (path==='/health' && req.method==='GET') {
    return send(privateDashboard ? {ok:true,service:'munim'} :
      {ok:true,service:'munim',configured:sarvam.configured(),uptimeSec:Math.round(process.uptime())})
  }
  if (path==='/voice/record_quote' || path==='/voice/get_lowest_live_quote') {
    const probe=pendingProbes.get(req.headers['x-munim-probe'])
    if (req.method==='GET' && probe?.path===path) return send({proof:probe.proof})
    const direct=hooks.authorized(req.headers.authorization)
    if (req.method!=='POST' || (!direct && !req.headers['x-munim-signature'])) {
      res.writeHead(401)
      return res.end()
    }
    if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase()!=='application/json') throw Error('Expected JSON.')
    const event=await bodyOf(req)
    if (!direct && !hooks.signedEvent(req.headers,path,event)) {
      res.writeHead(401)
      return res.end()
    }
    return send(hooks.handleTool(path.slice(7),event))
  }
  if (['GET','HEAD'].includes(req.method) && files.has(path))
    return send(files.get(path),staticMime(path),path==='/sw.js'?{'Cache-Control':'no-cache'}:{})
  const guest=!signedIn(req)
  if (req.method==='GET' && path==='/config' && guest && !publicCalls) {
    return send({guest:true,configured:false,today:todayIST(),voices:sarvam.BUILTIN_VOICES,
      phone:{missing:[],contacts:[],dialingAllowed:false}})
  }
  if (req.method==='GET' && path==='/signin') {
    if (!dashboardAccess(req,res)) return
    res.writeHead(303,{Location:'/'})
    return res.end()
  }
  if (req.method==='GET' && /^\/campaigns(?:\/[a-f0-9-]{36})?\/?$/i.test(path))
    return send(files.get('/index.html'),staticMime('/index.html'))
  const demoRead=req.method==='POST' && ['/history','/history/detail','/history/conversation','/voices/list'].includes(path)
  const publicAction=publicCalls && (req.method==='GET' && path==='/config' ||
    req.method==='POST' && publicActions.has(path))
  if (guest && !demoRead && !publicAction) return dashboardAccess(req,res)
  if (path==='/config') {
    const {missing,config}=phoneSetup()
    return send({
      guest,publicCalls,
      configured:sarvam.configured(),
      today:todayIST(),
      models:sarvam.TOKEN_FACTORY_MODELS,
      voices:sarvam.BUILTIN_VOICES,
      phone:{
        missing,single:sarvam.setting('VOICE_DIAL_MODE')==='single',dialingAllowed,historyReady:history.ready,
        contacts:guest?[]:voice.contacts(config)
      }
    })
  }
  if (req.method!=='POST' || req.headers['x-munim']!=='browser') throw Error('Invalid request.')
  const data=await bodyOf(req)
  if (['/history','/history/detail','/history/conversation','/history/translate','/history/advise'].includes(path)) {
    if (!privateDashboard && !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))
      throw Error('Sign in to view campaign history.')
    const monitored=new Set([...sessions.values()].map(s=>s.run.historyId))
    function prepareReport(item) {
      if (item.status==='In progress' && !monitored.has(item.id)) item.status='Last known results'
      if (!guest) return
      delete item.campaign
      delete item.cohort
      for (const call of item.calls) {
        // The server looks up provider identifiers from storage for transcript reads.
        if (call.attemptId) call.attemptId=String(call.attempts.length || 1)
        if (call.interactionId) call.interactionId=true
        call.attempts.forEach((attempt,i)=>{attempt.id=String(i+1)})
      }
    }
    if (path!=='/history') {
      const saved=await history.get(data.id)
      if (!saved) throw Error('Refresh campaign history and select a campaign.')
      const row=await prices.repair(saved)
      if (path==='/history/detail') {
        prepareReport(row)
        return send(maskedReport(row))
      }
      if (path==='/history/advise') {
        if (row.goal==='availability') throw Error('Select a campaign with prices.')
        const offers=await voice.historyOffers(row)
        const advice=await sarvam.adviseQuotes(row,offers,null,data.model,AbortSignal.timeout(45000))
        return send(maskedReport(advice))
      }
      if (!Number.isInteger(data.index) || !row.calls[data.index]) throw Error('Refresh campaign history and select a vendor.')
      const conversation=await voice.historyConversation(row,data.index)
      if (path==='/history/translate') {
        await sarvam.translateTurns(conversation.turns,data.target,false,AbortSignal.timeout(60000))
      }
      return send(maskedReport(conversation))
    }
    const page=await history.list(data.offset)
    page.items.forEach(prepareReport)
    return send(maskedReport(page))
  }
  if (path==='/phone/check' || path==='/start' && data.phone===true) {
    const allowedHost = render ? renderHost : sarvam.setting('PUBLIC_HOST')
    const hostOk = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host) || (allowedHost && req.headers.host === allowedHost)
    const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    if (!hostOk || (!privateDashboard && !local) || req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin')
      throw Error('Start phone tests from the configured Munim dashboard.')
    if (path==='/phone/check') return send(await preflight(requirePhone()))
  }
  if (path==='/transcribe') {
    if (!data.audio) throw Error('Please send a voice clip.')
    const lang=url.searchParams.get('lang')||'unknown'
    return send(await sarvam.transcribeRequest(data.audio,lang,data.mimeType))
  }
  if (path==='/brief') {
    const today=todayIST()
    if (data.audio) {
      const lang=url.searchParams.get('lang')||'unknown'
      return send(review(await sarvam.dictate(data.audio,today,lang,data.mimeType),today))
    }
    const text=data.text
    if (typeof text!=='string'||!text.trim()||text.length>1000) throw Error('Keep the transcript under 1,000 characters.')
    return send(review({text,language:data.language,fields:await sarvam.brief(text,today)},today))
  }
  if (path==='/document') {
    if (!data.file) throw Error('Upload a PDF or image of a past bill or quote.')
    const name=url.searchParams.get('name')||'bill.pdf'
    const lang=url.searchParams.get('lang')||'indic'
    return send(await sarvam.extractBillDocument(data.file,name,data.mimeType,lang))
  }
  if (path==='/voices/list') {
    const voices=await sarvam.listClonedVoices()
    return send({voices:voices.map(({id,name,language},i)=>({
      id:guest?(publicCalls?voiceRef(id):'demo-'+i):id,name:maskMobiles(name),language:maskMobiles(language)
    }))})
  }
  if (path==='/voices/create') {
    if (guest && url.searchParams.get('consent')!=='true') throw Error('Confirm permission to share this voice.')
    if (!data.audio) throw Error('Record or upload a 10–15 second voice sample first.')
    const name=(url.searchParams.get('name')||'').trim()||'Munim Buyer Voice'
    const lang=url.searchParams.get('lang')||'en-IN'
    const created=await sarvam.createClonedVoice(data.audio,name,lang,data.mimeType)
    return send(guest?{id:voiceRef(created.id),name:maskMobiles(created.name),language:created.language}:created)
  }
  if (path==='/voices/delete') {
    const deleted=await sarvam.deleteClonedVoice(data.id)
    voiceRefs.delete(deleted.id)
    return send(deleted)
  }
  if (path==='/voices/preview') {
    const sample=typeof data.text==='string' && data.text.trim()
      ? data.text.trim().slice(0,300)
      : 'Namaste ji, main Munim bol raha hoon. Sab milakar best rate kya hoga?'
    const voiceId=selectedVoiceId(data.voiceId,guest)
    const speech=await sarvam.speak(sample, undefined, {
      voiceId,
      speaker:sarvam.safeSpeaker(data.speaker||'shubh'),
      language:data.language||'hi-IN'
    })
    return send(speech,'audio/wav')
  }
  if (path==='/start') {
    if (guest) {
      if (data.live===true && data.phone!==true) throw Error('Use manual replies for practice.')
      if (data.phone===true && (!Array.isArray(data.contacts) || data.contacts.some(c=>typeof c==='string')))
        throw Error('Enter your own recipient numbers.')
    }
    return send(await start(data.brief,data.live===true,data.phone===true,data.approved===true,data.contacts,{
      publicRun:guest,
      reviewId:data.reviewId,
      advisorModel:data.advisorModel,voiceId:selectedVoiceId(data.voiceId,guest),voiceSpeaker:data.voiceSpeaker,anchor:data.anchor,usedModels:data.usedModels,subtitleLang:data.subtitleLang
    }))
  }
  const session=sessions.get(req.headers['x-munim-session'] || (!privateDashboard && req.headers.authorization))
  if (!session || session.detached || (guest && !session.run.publicRun)) throw Error('Session expired. Start a new request.')
  const {run,call}=session
  expire(run)
  if (path==='/state') return send(view(session))
  if (!call) {
    const selected=run.calls[data.id]
    if (path==='/translate') {
      const target = data.target || run.subtitleLang || 'en-IN'
      const targets = selected ? [selected] : run.calls
      const turns=targets.flatMap(c=>c.turns)
      await sarvam.translateTurns(turns,target,data.roman===true,run.signal)
      run.subtitleLang=target
      for (const turn of turns) if (turn.translation) run.usedModels.add(turn.translation.model)
      return send(view(session))
    }
    if (path==='/advise') {
      const model = sarvam.safeAdvisorModel(data.model || run.advisorModel || 'gemma4')
      run.advisorModel = model
      const snapshot = view(session)
      run.advice = await sarvam.adviseQuotes(run.brief, snapshot.calls, run.anchor, model, run.signal)
      run.usedModels.add(model === 'sarvam-105b' ? 'sarvam-105b' : 'token-factory')
      return send(view(session))
    }
    if (run.phone && path!=='/delete') throw Error('Manage phone campaigns in Voice Agents.')
    if (path==='/stop') {
      for (const c of run.calls) {
        if (active.includes(c.stage)||c.stage==='invited') {
          c.controller?.abort()
          endCall(c,'Stopped by customer')
        }
      }
    } else if (path==='/book' && selected) book(run,selected,data.revision)
    else if (path==='/delete') {
      // Leaving the live view must not drop queued callbacks or stop history updates.
      if (run.phone && (run.historyError || monitoring(run))) session.detached=true
      else cleanup(run)
      return send({})
    } else throw Error('Unknown customer action.')
  } else if (path==='/join' && call.stage==='invited' && data.consent===true) {
    join(call,run.brief)
  } else if (path==='/leave' && ['invited',...active].includes(call.stage)) {
    call.controller?.abort()
    endCall(call,'Vendor declined')
  } else if (path==='/share-price' && typeof data.allowed==='boolean') {
    if (run.phone || run.brief.goal!=='bargain' || call.stage!=='quoted' || data.revision!==call.proof ||
        eligibility(call,run.brief)) throw Error('This quote cannot be shared.')
    call.sharePrice=data.allowed
  } else if (path==='/reply') {
    if (data.audio && !run.live) throw Error('Voice requires a live session.')
    await respond(run,call,{...data,index:data.audio?Number(url.searchParams.get('index')):data.index})
  } else if (path==='/speak' && run.live && active.includes(call.stage)) {
    const prompt=call.turns.at(-1)
    if (data.index!==call.turns.length-1) throw Error('Turn changed.')
    const speech = await sarvam.speak(prompt.text, undefined, { voiceId: run.voiceId, speaker: run.voiceSpeaker || 'shubh', language: data.language || 'hi-IN' })
    run.usedModels.add(run.voiceId ? 'content-studio' : 'bulbul:v3')
    return send(speech,'audio/wav')
  } else if (path==='/decision' && typeof data.accept==='boolean') {
    decide(run,call,data.accept)
  } else throw Error('Action unavailable. Check the current conversation.')
  send(view(session))
}

const publicFeedback=new Set([
  'Confirm permission to share this voice', 'Refresh the voice list and select a voice again',
  'Enter your own recipient numbers', 'Use manual replies for practice',
  'Review the request with AI again before calling', 'The request changed after AI review',
  'The vendor message may contain your private budget', 'Enter or select between one and five recipients',
  'Enter a valid Indian mobile number', 'Confirm consent before placing real calls',
  'Session expired', 'Refresh campaign history and select a campaign', 'Please speak a little longer',
  'Outbound calls are disabled on this server', 'Each recipient can only be selected once',
  'The recipient cannot be the outbound caller number', 'Clip too long'
])
function visitorError(error) {
  // Only return fixed form feedback. Provider errors can contain private details.
  const message=error.message || ''
  if (publicCalls) {
    const feedback=message.split('.')[0]
    if (publicFeedback.has(feedback)) return feedback+'.'
    if (message.includes('Callback check failed')) return 'Callback check failed. Ask the owner to check the connection.'
    if (message.includes('Cannot save campaign history')) return 'Cannot save campaign history. No calls submitted.'
  }
  return 'This information is currently unavailable.'
}

export function createServer() {
  return http.createServer((req,res)=>route(req,res).catch(error=>{
    if (res.headersSent) return res.end()
    res.writeHead(400,{'content-type':'application/json; charset=utf-8'})
    res.end(JSON.stringify({error:signedIn(req)?error.message:visitorError(error)}))
  }))
}

export function startServer(listenPort=port, listenHost=host) {
  const servers = []
  if (callbackPort) {
    if (callbackPort===listenPort) throw Error('Use a separate VOICE_CALLBACK_PORT for the tool ingress.')
    const cb = createServer()
    cb.listen(callbackPort,'127.0.0.1')
    servers.push(cb)
  }
  const main = createServer()
  main.listen(listenPort, listenHost, () => {
    const addr = main.address()
    const boundPort = typeof addr === 'object' && addr ? addr.port : listenPort
    console.log(`Munim · http://${listenHost}:${boundPort} · Sarvam ${sarvam.configured()?'configured':'key missing'}`)
  })
  servers.push(main)
  return { main, servers }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { servers } = startServer()
  // Sweep existing reports after deployment without blocking server startup.
  async function backfill(retries) {
    try { await prices.scan() } catch {
      console.warn('Campaign price scan unavailable.')
      if (retries) setTimeout(()=>backfill(retries-1),60000).unref()
    }
  }
  if (history.ready && sarvam.setting('VOICE_AGENT')) setTimeout(()=>backfill(2),5000).unref()
  const shutdown = () => {
    clearInterval(sweepTimer)
    for (const srv of servers) srv.close()
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}
