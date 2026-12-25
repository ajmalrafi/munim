import {randomUUID} from 'node:crypto'
import {setting,review} from './models.js'
import {scope,endCall} from '../quotes/policy.js'
import {reconcile} from '../quotes/receipt.js'

export function settings() {
  const [key,org,workspace,app,campaign]=['KEY','ORG','WORKSPACE','AGENT','CAMPAIGN'].map(k=>setting('VOICE_'+k))
  const numbers=(setting('VOICE_TEST_NUMBERS')||'').split(',').map(s=>s.trim())
  if (!key || ![org,workspace,app,campaign].every(s=>s && /^[\w-]+$/.test(s)) ||
      numbers.length<3 || numbers.length>5 || numbers.some(n=>!/^\+91[6-9]\d{9}$/.test(n)) ||
      new Set(numbers).size!==numbers.length) return null
  return {key,org,workspace,app,campaign,numbers}
}

async function request(config,path,body,signal) {
  const res=await fetch('https://apps.sarvam.ai/api/'+path,{
    method:body?'POST':'GET',headers:{'X-API-Key':config.key,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,
    signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])
  })
  if (!res.ok) throw Error('Voice Agents HTTP '+res.status)
  return res
}

export async function launch(run,config) {
  const {org,workspace,campaign,numbers}=config
  const users=run.calls.map(c=>{
    return {user_identifier:c.remoteId,user_phone_number:numbers[c.id],
      app_variables:{job_scope:scope(run.brief),dial_ref:c.remoteId}}
  })
  // A submission timeout may have queued calls. Never resubmit automatically.
  const path='scheduling/v1/orgs/'+org+'/workspaces/'+workspace+'/campaigns/'+campaign+'/cohorts/stream'
  const response=await request(config,path,{name:'munim-'+randomUUID(),users},run.signal)
  const result=await response.json()
  if (!result.cohort_id) throw Error('Missing cohort ID. Check the campaign before dialing again.')
  run.cohort=result.cohort_id
  run.notice=result.result?.rejected_records?'Some contacts rejected. Check campaign results.':'Cohort submitted · waiting for call results'
}

export async function applyAttempt(run,c,a,loadTranscript,analyze=review) {
  if (c.stage!=='dialing'||c.processed===a.attempt_id || !a.attempt_id || !a.end_datetime) return
  const retries=Number(a.retry_attempt||0)
  if (retries < (c.retries||0)) return
  c.retries=retries
  const status=a.connectivity_status
  c.progress={busy:'Busy',no_answer:'No answer',connected:'Connected',failed:'Call failed'}[status]||'Unreachable'
  if (/voicemail|answering.machine/i.test([a.failure_reason,a.ended_by,a.disconnect_reason].join(' ')))
    return endCall(c,'Voicemail')
  if (status!=='connected' || !a.interaction_id) {
    if (/retry|reschedule/i.test(a.next_action_status||'')) {
      c.progress+=' · retry scheduled'
      c.processed=a.attempt_id
    } else endCall(c,c.progress)
    return
  }
  const {messages}=await loadTranscript(a.interaction_id)
  if (!messages?.length) return
  c.turns=messages.filter(t=>['assistant','user'].includes(t.role) && typeof t.content==='string')
    .map(t=>({speaker:t.role==='user'?c.name:'Munim',text:t.content}))
  c.finished=Date.parse(/Z|[+-]\d\d:\d\d$/.test(a.end_datetime)?a.end_datetime:a.end_datetime+'Z')
  if (!Number.isFinite(c.finished)) return endCall(c,'Unknown call time')
  c.interaction=a.interaction_id
  c.progress='Reviewing transcript'
  c.reviewStatus='Reviewing'
  try {
    const audit=await analyze(c.turns)
    if (run.signal.aborted) return
    reconcile(c,run.brief,audit)
    if (c.liveQuote && (c.liveQuote.phase!=='confirmed' || c.liveQuote.interaction!==c.interaction ||
        c.liveQuote.amount!==c.total || c.liveQuote.slot!==c.slot)) c.mismatch=true
    c.reviewStatus='Sarvam 105B'
    if (audit.voicemail && c.turns.length===0) c.reason='Voicemail'
  } catch {
    c.reviewStatus='Review unavailable'
    endCall(c,'Transcript needs review')
  }
}

function analytics(config) {
  return 'analytics/v1/'+[config.org,config.workspace,config.app].join('/')+'/'
}

export async function sync(run,config) {
  if (run.syncing || !run.cohort || run.signal.aborted) return
  const open=run.calls.filter(c=>c.stage==='dialing')
  if (!open.length) return
  run.syncing=true
  try {
    const query=new URLSearchParams({start_datetime:new Date(run.created-60000).toISOString(),
      end_datetime:new Date().toISOString(),limit:'100'})
    const get=async path=>(await request(config,analytics(config)+path,null,run.signal)).json()
    const {items}=await get('attempts?'+query)
    await Promise.all(open.map(async c=>{
      const attempt=items.filter(a=>a.campaign_id===config.campaign && a.cohort_id===run.cohort &&
        a.user_identifier===c.remoteId).sort((a,b)=>b.retry_attempt-a.retry_attempt)[0]
      if (attempt) await applyAttempt(run,c,attempt,id=>get('transcripts/'+encodeURIComponent(id)))
    }))
    run.notice='Campaign results · retries managed by Sarvam'
  } catch {
    run.notice='Analytics delayed · check Voice Agents dashboard'
  } finally {run.syncing=false}
}

export async function recording(run,c) {
  if (!c.interaction || !run.config) throw Error('No phone recording available.')
  const path=analytics(run.config)+'recordings/'+encodeURIComponent(c.interaction)
  return Buffer.from(await (await request(run.config,path,null,run.signal)).arrayBuffer())
}
