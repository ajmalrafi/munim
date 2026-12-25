import * as hooks from './sarvam/tools.js'
import * as voice from './sarvam/campaign.js'
import {receipt,reconcile} from './quotes/receipt.js'
import http from 'node:http'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import * as sarvam from './sarvam/models.js'
import {active, todayIST, validateBrief, scope, join, negotiate, eligibility, book, decide, endCall} from './quotes/policy.js'

const sessions = new Map()
const files = new Map(['index.html','app.js','style.css','mic.js'].map(name=>
  ['/'+name, readFileSync(new URL('../public/'+name,import.meta.url))]))
const vendors = ['CoolFix AC','Breeze Care','Urban Air','Frost Assist','AirWorks']
let lastCampaign=0
const port = Number(process.env.PORT || 4173)

async function start(brief,live,phone,approved) {
  const config=phone && voice.settings()
  if (phone && !hooks.ready()) throw Error('Configure the Voice Agents tool secret first.')
  brief=validateBrief(brief)
  if (phone && (!live || !config || !approved || brief.count>config.numbers.length))
    throw Error('Check Voice Agents configuration, contact count and consent.')
  if (phone && Date.now()-lastCampaign<600000) throw Error('Wait ten minutes before a second campaign.')
  if (live && !sarvam.configured()) throw Error('Add the Sarvam key first.')
  if (sessions.size >= 160) throw Error('Session capacity reached. Restart the demo to clear it.')
  const owner = randomUUID()
  const calls = vendors.slice(0,brief.count).map((name,id)=>({
    name:phone?'Test vendor '+(id+1):name,id,phone,token:phone?undefined:randomUUID(),turns:[],stage:phone?'dialing':'invited',counters:0,created:Date.now()
  }))
  const run = {owner,calls,brief,live,phone,config,signal:AbortSignal.timeout(7200000),created:Date.now()}
  if (phone) {
    for (const c of calls) c.remoteId=randomUUID()
    hooks.register(run)
    lastCampaign=Date.now()
    try {await voice.launch(run,config)}
    catch (err) {hooks.unregister(run); throw Error(err.message+' Check campaign delivery before retrying.')}
    run.timer=setInterval(()=>voice.sync(run,config),10000)
    run.timer.unref()
  }
  sessions.set(owner,{run})
  for (const call of calls) if (call.token) sessions.set(call.token,{run,call})
  return {owner}
}

function cleanup(run) {
  if (run.phone) hooks.unregister(run)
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
setInterval(()=>{
  for (const {run,call} of sessions.values()) {
    if (call) continue
    if (Date.now()-run.created>2*3600000) cleanup(run)
    else expire(run)
  }
},15000).unref()

function view({run,call}) {
  const {live,brief,booking,calls}=run
  return {live,phone:run.phone,notice:run.notice,brief:call ? undefined : brief,scope:scope(brief),vendor:call?.id,
    booking:!call || booking?.id===call.id ? booking : undefined,
    calls:(call?[call]:calls).map(c=>({
      id:c.id,name:c.name,token:call ? undefined : c.token,stage:c.stage,
      receipt:receipt(c,brief),progress:c.stage==='dialing'?c.progress:undefined,retries:c.retries,recording:!!c.interaction,
      opening:c.opening??c.liveQuote?.opening,total:c.total??c.liveQuote?.amount,expires:c.expires,proof:c.proof,
      busy:!!c.controller,reason:eligibility(c,brief),
      turns:c.turns.map(({speaker,text,time,audio})=>({speaker,text,time,recorded:!!audio}))
    }))}
}

async function bodyOf(req) {
  let length=0
  const chunks=[]
  for await(const part of req) {
    length+=part.length
    if (length>1000000) throw Error('Clip too long. Keep turns under 25 seconds.')
    chunks.push(part)
  }
  const bytes=Buffer.concat(chunks)
  if (req.headers['content-type']==='audio/wav') {
    if (bytes.toString('ascii',0,4)!=='RIFF' || bytes.length<2000) throw Error('Please record a longer turn.')
    return {audio:bytes}
  }
  if (bytes.length>8192) throw Error('Message too long.')
  return bytes.length ? JSON.parse(bytes) : {}
}

async function analyze(c,brief) {
  try {
    reconcile(c,brief,await sarvam.review(c.turns))
    c.reviewStatus='Sarvam 105B'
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
    let {audio,text,intent,total}=data
    if (audio) text=await sarvam.transcribe(audio,signal)
    if (typeof text!=='string' || !text.trim() || text.length>600) throw Error('Enter a short reply.')
    const facts = run.live ? await sarvam.interpret(c.turns.at(-1).text,text,signal) :
      {intent,total,uncertain:intent==='unclear'}
    expire(run)
    if (signal.aborted) throw Error('Call ended.')
    negotiate(c,run.brief,facts,{speaker:c.name,text,time:Date.now(),audio})
    if (run.live && !active.includes(c.stage)) await analyze(c,run.brief)
  } finally {
    delete c.controller
  }
}

async function route(req,res) {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
  const url=new URL(req.url,'http://localhost')
  const path=url.pathname==='/'?'/index.html':url.pathname
  function send(data,type='application/json') {
    res.setHeader('Content-Type',type+'; charset=utf-8')
    res.end(Buffer.isBuffer(data)?data:JSON.stringify(data))
  }
  if (files.has(path)) return send(files.get(path),path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html')
  if (path==='/voice/record_quote' || path==='/voice/get_lowest_live_quote') {
    if (req.method!=='POST' || !hooks.authorized(req.headers.authorization)) {
      res.writeHead(401)
      return res.end()
    }
    if (req.headers['content-type']?.split(';')[0]!=='application/json') throw Error('Expected JSON.')
    return send(hooks.handleTool(path.slice(7),await bodyOf(req)))
  }
  if (path==='/config') return send({configured:sarvam.configured(),phoneCount:hooks.ready() ? voice.settings()?.numbers.length||0 : 0,today:todayIST()})
  if (req.method!=='POST' || req.headers['x-munim']!=='browser') throw Error('Invalid request.')
  const data=await bodyOf(req)
  if (path==='/brief') {
    if (data.audio) return send(await sarvam.dictate(data.audio,todayIST()))
    const text=data.text
    if (typeof text!=='string'||!text.trim()||text.length>600) throw Error('Please give a short service brief.')
    return send({text,fields:await sarvam.brief(text,todayIST())})
  }
  if (path==='/start') return send(await start(data.brief,data.live===true,data.phone===true,data.approved===true))
  const session=sessions.get(req.headers.authorization)
  if (!session) throw Error('Session expired. Start a new request.')
  const {run,call}=session
  expire(run)
  if (path==='/state') return send(view(session))
  if (!call) {
    const selected=run.calls[data.id]
    if (path==='/recording' && selected?.interaction) return send(await voice.recording(run,selected),'audio/wav')
    if (run.phone && !['/audio','/delete'].includes(path)) throw Error('Manage phone campaigns in Voice Agents.')
    if (path==='/stop') {
      for (const c of run.calls) {
        if (active.includes(c.stage)||c.stage==='invited') {
          c.controller?.abort()
          endCall(c,'Stopped by customer')
        }
      }
    } else if (path==='/book' && selected) book(run,selected,data.revision)
    else if (path==='/delete') {
      cleanup(run)
      return send({})
    } else if (path==='/audio') {
      const clip=selected?.turns[data.index]?.audio
      if (!clip) throw Error('Recording unavailable.')
      return send(clip,'audio/wav')
    } else throw Error('Unknown customer action.')
  } else if (path==='/join' && call.stage==='invited' && data.consent===true) {
    join(call,run.brief)
  } else if (path==='/leave' && ['invited',...active].includes(call.stage)) {
    call.controller?.abort()
    endCall(call,'Vendor declined')
  } else if (path==='/reply') {
    if (data.audio && !run.live) throw Error('Voice requires a live session.')
    await respond(run,call,{...data,index:data.audio?Number(url.searchParams.get('index')):data.index})
  } else if (path==='/speak' && run.live && active.includes(call.stage)) {
    const prompt=call.turns.at(-1)
    if (data.index!==call.turns.length-1) throw Error('Turn changed.')
    prompt.audio ??= await sarvam.speak(prompt.text)
    return send(prompt.audio,'audio/wav')
  } else if (path==='/decision' && typeof data.accept==='boolean') {
    decide(run,call,data.accept)
  } else throw Error('Action unavailable. Check the current conversation.')
  send(view(session))
}

http.createServer((req,res)=>route(req,res).catch(error=>{
  res.writeHead(400,{'content-type':'application/json'})
  res.end(JSON.stringify({error:error.message}))
})).listen(port,'127.0.0.1',()=>console.log(`Munim · http://127.0.0.1:${port} · Sarvam ${sarvam.configured()?'configured':'key missing'}`))
