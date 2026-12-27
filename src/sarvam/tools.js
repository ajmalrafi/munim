import {deadline,maxPrice} from '../quotes/policy.js'
// Single-process demo. Only a validated, server-bound dial reference selects a job.
import {createHmac,timingSafeEqual} from 'node:crypto'
import {setting} from './models.js'

const attempts=new Map()
export function register(run) {
  for (const call of run.calls) attempts.set(call.remoteId,{run,call})
}
export function unregister(run) {
  for (const c of run.calls) attempts.delete(c.remoteId)
}

let cachedSecret=setting('VOICE_TOOL_SECRET')
function activeSecret() {
  if ((cachedSecret?.length||0)<32) cachedSecret=setting('VOICE_TOOL_SECRET')
  return cachedSecret
}
export function ready() {
  return (activeSecret()?.length||0)>=32
}

export function authorized(header) {
  const secret=activeSecret()
  if ((secret?.length||0)<32 || typeof header!=='string') return false
  const expected=Buffer.from('Bearer '+secret)
  const supplied=Buffer.from(header)
  return expected.length===supplied.length && timingSafeEqual(expected,supplied)
}

export function signedEvent(headers,path,body) {
  const time=headers['x-munim-time'], signature=headers['x-munim-signature']
  if (!ready() || !/^\d{13}$/.test(time) || Math.abs(Date.now()-Number(time))>30000 ||
      !/^[a-f0-9]{64}$/.test(signature)) return false
  const expected=createHmac('sha256',activeSecret()).update([time,path,JSON.stringify(body)].join('\n')).digest()
  return timingSafeEqual(expected,Buffer.from(signature,'hex'))
}

const stop={action:'stop',revision:0,amount_inr:0}
const answer=(action,revision,amount_inr=0)=>({action,revision,amount_inr})

function eligiblePeer(run,call,now) {
  let best=Infinity
  for (const peer of run.calls) {
    const q=peer.liveQuote
    if (peer===call || !q || q.phase!=='confirmed' || !q.permitted ||
        q.until<=now || q.slot!==call.liveQuote.slot || peer.mismatch ||
        peer.stage==='closed' || peer.reviewStatus && !peer.reviewStatus.startsWith('Sarvam ') || peer.remoteId===call.remoteId) continue
    best=Math.min(best,q.amount)
  }
  return best
}

function shouldBargain(b,q,amount) {
  // A target is a guide, never a reason to accept the first flexible price.
  return b.goal!=='quote' && !q.firm && q.rounds<2 &&
    (!q.rounds || !b.target || amount>b.target)
}

function counter(run,call,now) {
  const q=call.liveQuote
  if (q.phase!=='priced' || !shouldBargain(run.brief,q,q.amount)) return answer('readback',q.revision)
  if (q.rounds===1) return answer('ask_best',q.revision)
  const peer=eligiblePeer(run,call,now)
  if (peer<q.amount && (!run.brief.ceiling || peer<=run.brief.ceiling)) return answer('match',q.revision,peer)
  const target=run.brief.target
  return target && target<q.amount ? answer('ask_target',q.revision,target) : answer('ask_best',q.revision)
}

// Connectors can serialize primitive JSON fields as text. Never infer a
// missing binding, revision, amount or consent flag.
function normalizeFields(input) {
  if (!input || typeof input!=='object' || Array.isArray(input)) return input
  const fields={...input}
  if (typeof fields.revision==='string' && /^[0-7]$/.test(fields.revision))
    fields.revision=Number(fields.revision)
  if (typeof fields.amount_inr==='string' && /^(?:0|[1-9]\d{0,8})$/.test(fields.amount_inr))
    fields.amount_inr=Number(fields.amount_inr)
  for (const key of ['firm','share_price']) {
    if (fields[key]==='true' || fields[key]==='false') fields[key]=fields[key]==='true'
  }
  return fields
}

// A revision identifies a particular vendor reply. An identical delivery returns
// the original decision. A counter lookup reserves at most one question per revision.
export function handleTool(name,input,now=Date.now()) {
  input=normalizeFields(input)
  const entry=attempts.get(input?.dial_ref)
  const result=applyTool(entry,name,input,now)
  if (entry?.run.capture && entry.call.liveQuote) void entry.run.capture()
  return result
}

function applyTool(entry,name,input,now) {
  if (!entry || typeof input.interaction_id!=='string' || !input.interaction_id.trim() ||
      input.interaction_id.length>200 || !Number.isInteger(input.revision)) return stop
  const {run,call}=entry
  if (run.brief.goal==='availability' || run.signal.aborted || call.stage!=='dialing' || call.reviewStatus ||
      now>=deadline(run.brief)) return stop
  const bound=['dial_ref','interaction_id','revision']
  const keys=name==='record_quote'?[...bound,'event','amount_inr','slot_ist','firm','share_price']:bound
  if (!['record_quote','get_lowest_live_quote'].includes(name) ||
      Object.keys(input).length!==keys.length || !keys.every(k=>Object.hasOwn(input,k))) return stop
  if (!call.liveQuote && (name!=='record_quote' || input.revision!==0)) return stop
  const q=call.liveQuote??={phase:'new',revision:0,rounds:0,interaction:input.interaction_id,started:now}
  if (input.interaction_id!==q.interaction || now-q.started>=120000) return stop
  if (name==='get_lowest_live_quote') {
    if (input.revision!==q.revision || q.phase!=='priced') return stop
    if (!q.decision) {
      q.decision=counter(run,call,now)
      if (q.decision.action!=='readback') q.rounds++
    }
    return q.decision
  }
  const {event,amount_inr:amount,slot_ist:slot,firm,share_price:share}=input
  const fingerprint=JSON.stringify([input.revision,event,amount,slot,firm,share])
  if (q.last===fingerprint && !['void','opt_out'].includes(q.phase)) return q.result
  if (['void','opt_out'].includes(event)) {
    if (amount!==0 || slot!=='' || firm!==false || share!==false) return stop
    q.phase=event
    q.permitted=false
    call.progress=event==='opt_out'?'Do not call':'Withdrawn'
    return stop
  }
  if (input.revision!==q.revision || q.revision>=7 || ['void','opt_out','confirmed'].includes(q.phase)
    || !Number.isInteger(amount) || amount<1 || amount>maxPrice || typeof firm!=='boolean' ||
    typeof share!=='boolean' || typeof slot!=='string') return stop
  const b=run.brief
  const validSlot=!b.start ? slot==='' : /^([01]\d|2[0-3]):[0-5]\d$/.test(slot) && slot>=b.start && slot<b.end &&
    now<deadline(b,slot)
  let action
  if (event==='opening' && q.phase==='new' && slot==='' && !share) {
    q.opening=amount
    q.firm=firm
    action='probe'
    call.progress='Checking fees'
  } else if (event==='all_in' && !share && validSlot &&
      (q.phase==='opening' || q.phase==='priced' && q.decision && q.decision.action!=='readback')) {
    if (q.phase==='priced' && (q.slot!==slot || !firm && amount>q.amount)) return stop
    const unchanged=q.phase==='priced' && amount===q.amount
    q.baseline??=amount
    q.slot=slot
    q.amount=amount
    q.firm=firm || unchanged || q.firm===true
    delete q.decision
    action=shouldBargain(b,q,amount) ? 'compare' : 'readback'
    if (action==='readback' && b.ceiling && amount>b.ceiling) {
      q.phase='over_limit'
      call.progress='Above your limit'
      return stop
    }
    call.progress=action==='compare'?'Negotiating':'Checking terms'
  } else if (event==='confirmed' && q.phase==='priced' && q.slot===slot && amount===q.amount &&
      (!b.ceiling || amount<=b.ceiling) &&
      (q.result.action==='readback' || q.decision?.action==='readback')) {
    q.until=Math.min(now+1800000,deadline(b,slot))
    q.permitted=share
    action='finish'
    call.progress='Agreed · awaiting transcript'
  } else return stop
  q.phase=event==='all_in'?'priced':event
  q.last=fingerprint
  q.result=answer(action,++q.revision)
  return q.result
}
