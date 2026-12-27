import {randomUUID} from 'node:crypto'
import {setting,review} from './models.js'
import {agentScope,endCall,maxPrice} from '../quotes/policy.js'
import {reconcile} from '../quotes/receipt.js'
import {indianMobile} from '../../public/phone.js'
import {greeting} from './greetings.js'

const roster=new Map()
function contact(number) {
  if (!roster.has(number)) roster.set(number,randomUUID())
  return {id:roster.get(number),label:phoneLabel(number)}
}

export const phoneLabel=number=>'Mobile ending in '+number.slice(-4)

function workspaceSettings(missing) {
  const org=setting('VOICE_ORG')
  const workspace=setting('VOICE_WORKSPACE')
  const key=setting('VOICE_KEY')||setting()
  if (!key) missing.push('VOICE_KEY or SARVAM_API_KEY')
  if (!org || !/^[\w-]+$/.test(org)) missing.push('VOICE_ORG')
  if (!workspace || !/^[\w-]+$/.test(workspace)) missing.push('VOICE_WORKSPACE')
  return {key,org,workspace}
}

export function setup() {
  const missing=[]
  const {org,workspace,key}=workspaceSettings(missing)
  const mode=setting('VOICE_DIAL_MODE')||'campaign'
  if (!['single','campaign'].includes(mode)) missing.push('VOICE_DIAL_MODE (single or campaign)')
  const single=mode==='single'
  const [app,campaign]=(single?['AGENT']:['AGENT','CAMPAIGN']).map(k=>{
    const value=setting('VOICE_'+k)
    if (!value || !/^[\w-]+$/.test(value)) missing.push('VOICE_'+k)
    return value
  })
  const version=Number(setting('VOICE_AGENT_VERSION'))
  if (!Number.isSafeInteger(version)||version<1) missing.push('VOICE_AGENT_VERSION')
  if (version===1 && app?.startsWith('Munim-AC-Te-')) missing.push('Product-capable VOICE_AGENT_VERSION (v1 uses AC service)')
  const connection=setting('VOICE_CONNECTION_ID')||setting('VOICE_CONNECTION')
  const caller=setting('VOICE_CALLER_NUMBER')||setting('VOICE_CALLER_ID')
  if (single && !/^[\w-]+$/.test(connection||'')) missing.push('VOICE_CONNECTION_ID')
  if (single && !/^\+\d{8,15}$/.test(caller||'')) missing.push('VOICE_CALLER_NUMBER')
  // Optional shortcuts only. A new recipient belongs to the current run.
  const saved=(setting('VOICE_TEST_NUMBERS')||'').split(',').map(indianMobile).filter(Boolean)
  const numbers=[...new Set(saved)].slice(0,5)
  return {missing,config:missing.length ? null : {key,org,workspace,app,campaign,numbers,single,version,connection,caller}}
}

export function settings() {
  return setup().config
}

export function contacts(config) {
  return config?.numbers.map(contact)||[]
}

export function select(config,selection) {
  if (!Array.isArray(selection) || !selection.length || selection.length>5)
    throw Error('Enter or select between one and five recipients.')
  const numbers=selection.map(item=>{
    if (typeof item==='string') {
      const saved=config.numbers.find(n=>contact(n).id===item)
      if (!saved) throw Error('Contact list changed. Refresh and review the selection.')
      return saved
    }
    const number=indianMobile(item?.number)
    if (!number) throw Error('Enter a valid Indian mobile number.')
    return number
  })
  if (new Set(numbers).size!==numbers.length) throw Error('Each recipient can only be selected once.')
  if (numbers.includes(config.caller)) throw Error('The recipient cannot be the outbound caller number.')
  return {...config,numbers}
}

async function request(config,path,body,signal) {
  const res=await fetch('https://apps.sarvam.ai/api/'+path,{
    method:body?'POST':'GET',headers:{'X-API-Key':config.key,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,
    signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])
  })
  if (!res.ok) {
    const hint={401:'Check the workspace API key.',403:'Check Voice Agents access.',404:'Check the organisation, workspace, campaign and agent IDs.',429:'Check rate limits and credits.'}
    throw Error('Voice Agents HTTP '+res.status+'. '+(hint[res.status]||'Check the Sarvam dashboard.'))
  }
  return res
}

function collection(config) {
  return 'scheduling/v1/orgs/'+config.org+'/workspaces/'+config.workspace+'/campaigns'
}

function campaignPath(config) {
  return collection(config)+'/'+config.campaign
}

// Read-only setup. Selecting or dialling a campaign is always a separate action.
export async function listCampaigns() {
  const missing=[]
  const config=workspaceSettings(missing)
  if (missing.length) throw Error('Set '+missing.join(', ')+' in your private .env first.')
  const rows=[]
  const signal=AbortSignal.timeout(20000)
  for (let offset=0; ; ) {
    const path=collection(config)+'?limit=100&offset='+offset
    const page=await (await request(config,path,null,signal)).json()
    if (!Array.isArray(page.items)) throw Error('Unexpected Voice Agents campaign list.')
    for (const item of page.items) {
      rows.push({
        name:item.name,status:item.status,VOICE_AGENT:item.app_id||item.app_config?.app_id,
        VOICE_CAMPAIGN:item.campaign_id,version:item.app_version??item.app_config?.app_version
      })
    }
    offset+=page.items.length
    if (!page.items.length || offset>=page.total || page.total==null) return rows
  }
}

export async function check(config,signal=AbortSignal.timeout(10000)) {
  if (config.single) return {single:true,version:config.version}
  const campaign=await (await request(config,campaignPath(config),null,signal)).json()
  if (campaign.campaign_id!==config.campaign) throw Error('Campaign ID mismatch. Check VOICE_CAMPAIGN.')
  if (campaign.status!=='active') throw Error('Activate the test campaign in Sarvam first.')
  if ((campaign.app_id||campaign.app_config?.app_id)!==config.app)
    throw Error('The campaign uses a different agent. Check VOICE_AGENT.')
  const version=campaign.app_version ?? campaign.app_config?.app_version
  const expected=setting('VOICE_AGENT_VERSION')
  if (expected && (!/^[1-9]\d*$/.test(expected) || Number(version)!==Number(expected)))
    throw Error('The committed agent version differs from VOICE_AGENT_VERSION. Check the campaign in Sarvam.')
  const attempts=campaign.app_config?.retry_config?.max_retries
  if (attempts!=null && Number(attempts)!==0)
    throw Error('Turn off campaign retries before testing.')
  return {version:version||null}
}

function variables(run,c) {
  const pricing=run.brief.goal==='availability'?'':' Log each all-inclusive total before readback. Only an explicit refusal or fixed price means firm. Wait for a reply. Silence never confirms a price. On stop, close politely without committing.'
  const flow=pricing+' Thank the vendor before ending.'
  return {job_scope:agentScope(run.brief)+flow,dial_ref:c.remoteId}
}

export async function launch(run,config) {
  const {numbers}=config
  if (config.single) {
    if (!numbers.length || numbers.length>5 || numbers.length!==run.calls.length) throw Error('Check the recipient list.')
    const path='outbounds/v1/orgs/'+config.org+'/workspaces/'+config.workspace+'/outbounds'
    const submissions=await Promise.allSettled(run.calls.map(async c=>{
      const payload={
        app_config:{
          app_id:config.app,app_version:config.version,app_type:'agent',
          connection_config:{connection_id:config.connection,agent_phone_number:config.caller},
          agent_variables:variables(run,c),
          app_overrides:greeting(run.brief)
        },
        user_config:{user_phone_number:numbers[c.id]}
      }
      // This POST dials immediately. Never retry an ambiguous submission.
      const result=await (await request(config,path,payload,run.signal)).json()
      if (!result.attempt_id) throw Error('Missing attempt ID. Check call logs before dialing again.')
      c.attemptId=result.attempt_id
    }))
    const failed=submissions.filter(r=>r.status==='rejected')
    if (failed.length===submissions.length) throw failed[0].reason
    if (failed.length) {
      run.uncertain=true
      for (const c of run.calls) if (!c.attemptId) c.progress='Submission uncertain. Check call logs before retrying.'
    }
    run.notice=failed.length?'Some submissions are uncertain. Check Sarvam call logs.':'Submitted. Waiting for call results.'
    return
  }
  const users=run.calls.map(c=>{
    return {user_identifier:c.remoteId,user_phone_number:numbers[c.id],
      app_variables:variables(run,c),app_overrides:greeting(run.brief)}
  })
  // A submission timeout may have queued calls. Never resubmit automatically.
  const path=campaignPath(config)+'/cohorts/stream'
  const response=await request(config,path,{name:'munim-'+randomUUID(),users},run.signal)
  const result=await response.json()
  if (!result.cohort_id) throw Error('Missing cohort ID. Check the campaign before dialing again.')
  if (result.status==='failed'||result.result?.rejected_records>=users.length)
    throw Error('Sarvam rejected the contacts. Check cohort validation.')
  run.cohort=result.cohort_id
  run.processing=result.status!=='completed'
  run.notice=result.result?.rejected_records?'Some contacts rejected. Check campaign results.':'Cohort submitted · waiting for call results'
}

function disposition(a) {
  const status=String(a.connectivity_status||'').toLowerCase()
  const reason=[status,a.failure_reason,a.disconnect_reason,a.ended_by].join(' ').toLowerCase().replace(/[_-]/g,' ')
  if (/voicemail|voice mail|answering machine/.test(reason)) return 'Voicemail'
  if (/wrong number|invalid number|invalid phone|unallocated|number does not exist|no such number/.test(reason)) return 'Wrong number'
  if (/unreachable|not reachable|out of coverage|switched off|out of service|not in service/.test(reason)) return 'Unreachable'
  if (/busy/.test(reason)) return 'Busy'
  if (/reject(?:ed|ion)?\b|declin(?:e|ed)\b/.test(reason)) return 'Declined'
  if (/no answer|not answered|unanswered|no pick ?up|not picked|ring(?:ing)? timeout|no response/.test(reason)) return 'No answer'
  if (status==='connected') return 'Answered'
  if (/cancel/.test(reason)) return 'Cancelled'
  return status==='failed'?'Failed':a.end_datetime?'Unknown':'Pending'
}

function recordAttempt(c,a) {
  const attempts=c.attempts??=[]
  let item=attempts.find(item=>item.id===a.attempt_id)
  if (!item) {
    item={id:a.attempt_id}
    attempts.push(item)
  }
  const seconds=a.duration_in_seconds
  Object.assign(item,{outcome:disposition(a),started:a.start_datetime||a.attempted_at||null,
    ended:a.end_datetime||null,language:a.language_name||null,
    duration:Number.isFinite(seconds)&&seconds>=0?seconds:null,
    reason:typeof a.failure_reason==='string'?a.failure_reason.slice(0,200):null,
    retry:Number(a.retry_attempt)||0})
  return item
}

function conversation(messages,vendor) {
  return messages.filter(t=>['assistant','user'].includes(t.role) && typeof t.content==='string')
    .map(t=>({speaker:t.role==='user'?vendor:'Munim',text:t.content}))
}

// Keep transcript evidence separate from tool events. Only an explicit total
// in the vendor's own words qualifies, never a counter or an AI readback.
export function spokenTotal(messages) {
  const text=messages.filter(m=>m.role==='user').at(-1)?.content
  if (typeof text!=='string' || /[?%]|\d\s*[-–/]\s*\d|\b(?:per|each|plus|extra|excluding|around|maybe|approx|if|not|or|to)\b|अलग|नहीं|अतिरिक्त|लगभग|अगर|प्रति| या /i.test(text)) return
  const amount='(?:₹|rs\\.?|inr)?\\s*(\\d[\\d,]*)(?:\\s*(?:rupees|रुपये|रुपए|रुपएँ))?'
  const all='(?:all[ -]inclusive|everything included|including everything|all included|सब कुछ|सब शामिल|सब मिलाकर|सब मिलाके)'
  const before=new RegExp('(?:^|\\s)'+amount+'\\s*(?:में|मे|with)?\\s*'+all+'[.!। ]*$','i')
  const after=new RegExp(all+'\\s*(?:is|है|करके|मिलाकर|:)?\\s*'+amount+'\\s*(?:है|होंगे)?[.!। ]*$','i')
  const match=text.match(before)||text.match(after)
  if (!match || !/^(?:\d+|\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)$/.test(match[1])) return
  const value=Number(match[1].replaceAll(',',''))
  if (value>0 && value<=maxPrice) return value
}

// Verify what was offered, independently of whether the vendor agreed to
// the readback and validity period. Never set proof, permission or savings.
function verifyVendorPrice(c) {
  const q=c.liveQuote
  const total=c.closing
  c.vendorPriceVerified=false
  if (!total || c.mismatch || c.reported?.withdrawn || ['void','opt_out'].includes(q?.phase) ||
      q?.interaction && q.interaction!==c.interaction) return
  const opening=q?.opening??c.reported?.opening
  const recorded=q?.amount??c.reported?.quoted
  if (recorded!=null && recorded!==total) return
  const last=c.turns.findLast(t=>t.speaker===c.name)?.text
  if (!last) return
  const text=last.trim().replace(/(\d),(?=\d)/g,'$1')
  // Match a complete statement, not a conditional, another supplier's
  // price, a unit rate, or a choice of totals ending with the same words.
  const fee=text.match(/^(?:डिलीवरी|डिलिवरी|delivery)(?: के| is)?\s*₹?(\d+)\s*(?:रुपये|रुपए|rupees)?[,। ]*(?:और|and)?\s*(?:बाकी|total)?\s*₹?(\d+)\s*(?:में|मे|with)?\s*(?:सब कुछ|सब शामिल|everything included|all inclusive)[.!। ]*$/i)
  if (fee) {
    c.vendorPriceVerified=Number(fee[2])===total && opening>0 && opening+Number(fee[1])===total
  } else {
    const direct=/^(?:(?:total|final|कुल)\s+)?(?:₹|rs\.?|inr)?\s*\d+\s*(?:rupees|रुपये|रुपए)?\s*(?:में|मे|with)?\s*(?:सब कुछ|सब शामिल|all[ -]inclusive|everything included|all included)[.!। ]*$/i
    c.vendorPriceVerified=direct.test(text) && (recorded??opening)===total
  }
  if (c.vendorPriceVerified) {
    c.priceRetries=0
    c.reason='Verified vendor quote · agreement not confirmed'
  }
}

// A trace records what the agent tried to submit, even if Munim returned
// stop. Never replay it as a callback or use it to establish an agreement.
export function tracePrices(trace,id) {
  if (trace?.interaction_id!==id) return {}
  const prices={}
  for (const turn of trace.turns||[]) for (const event of turn.events||[]) {
    if (event.event_type!=='ServerToolEvent.record_quote') continue
    const args=event.input?.args
    if (['void','opt_out'].includes(args?.event)) return {}
    const amount=args?.amount_inr
    if (!Number.isInteger(amount) || amount<1 || amount>maxPrice) continue
    if (args.event==='opening') prices.opening??=amount
    if (args.event==='all_in') prices.quoted=amount
  }
  return prices
}

// Analytics can publish the transcript before the quote events. Retry only
// the read-only trace, never the outbound request, callback or model review.
async function recoverLivePrices(c,loadPrices) {
  if (!loadPrices || !c.interaction || ['void','opt_out','confirmed'].includes(c.liveQuote?.phase)) {
    c.priceRetries=0
    return
  }
  if (c.liveQuote?.amount && c.liveQuote.opening || c.liveQuote?.interaction && c.liveQuote.interaction!==c.interaction) {
    c.priceRetries=0
    return
  }
  c.priceRetries=(c.priceRetries??5)-1
  try {
    const prices=await loadPrices(c.interaction)
    if (prices.withdrawn) {
      c.reported=prices
      c.closing=null
      c.priceRetries=0
      c.reason='Withdrawn'
      return
    }
    if (prices.opening || prices.quoted) {
      c.reported={...c.reported,...prices}
      if (c.stage==='closed' && !c.liveQuote?.amount) c.reason='Recorded by agent · unverified'
      if (c.stage==='closed') verifyVendorPrice(c)
    }
    if ((c.liveQuote?.opening || c.reported?.opening) && (c.liveQuote?.amount || c.reported?.quoted)) c.priceRetries=0
  } catch { /* Keep the existing amounts until the next sync. */ }
}

export async function applyAttempt(run,c,a,loadTranscript,analyze=review,loadPrices) {
  if (c.stage!=='dialing'||c.processed===a.attempt_id || !a.attempt_id) return
  const retries=Number(a.retry_attempt||0)
  if (retries < (c.retries||0)) return
  c.retries=retries
  const item=recordAttempt(c,a)
  if (c.interaction && c.interaction!==a.interaction_id) {
    delete c.reported
    delete c.closing
    delete c.vendorPriceVerified
    delete c.priceRetries
    delete c.interaction
  }
  if (!a.end_datetime && ['Pending','Answered'].includes(item.outcome)) return
  const status=a.connectivity_status
  c.progress=item.outcome
  if (['Wrong number','Voicemail','Declined'].includes(item.outcome)) return endCall(c,item.outcome)
  if (status==='connected' && !a.interaction_id) {
    c.progress='Waiting for interaction ID'
    return
  }
  if (status!=='connected') {
    if (/^(?:retry|reschedule|retry_scheduled|rescheduled|scheduled_retry)$/i.test(a.next_action_status||'')) {
      c.progress+=' · retry scheduled'
      c.processed=a.attempt_id
    } else endCall(c,c.progress)
    return
  }
  c.interaction=a.interaction_id
  const needsPrices=run.brief.goal!=='availability' && c.liveQuote?.phase!=='confirmed'
  let messages
  try {
    const transcript=await loadTranscript(c.interaction)
    if (!transcript.interaction_id || transcript.interaction_id===c.interaction) messages=transcript.messages
  } catch { /* The trace may already be ready. */ }
  if (!messages?.length) {
    if (needsPrices && c.priceRetries!==0) await recoverLivePrices(c,loadPrices)
    c.progress='Waiting for transcript'
    return
  }
  c.turns=conversation(messages,c.name)
  if (!c.liveQuote?.opening && c.turns.some(t=>t.speaker===c.name &&
    /^(?:(?:sorry|no|sir|ji|नहीं|जी)[ ,.!।]*)*(?:(?:this is (?:a |the )?|you (?:have )?(?:got|dialed|dialled) (?:the )?)?wrong number|galat (?:number|no\.)|गलत (?:नंबर|नम्बर)|रॉन्ग नंबर)(?:$|[ ,.!।])/i.test(t.text.trim()))) {
    item.outcome='Wrong number'
    delete c.reported
    c.priceRetries=0
    return endCall(c,'Wrong number')
  }
  c.finished=Date.parse(/Z|[+-]\d\d:\d\d$/.test(a.end_datetime)?a.end_datetime:a.end_datetime+'Z')
  if (!Number.isFinite(c.finished)) return endCall(c,'Unknown call time')
  if (needsPrices) {
    if (!['void','opt_out'].includes(c.liveQuote?.phase)) c.closing=spokenTotal(messages)
    // A spoken readback cannot replace missing tool evidence. Avoid billing
    // the customer for an AI review which cannot make this quote eligible.
    if (c.priceRetries!==0) await recoverLivePrices(c,loadPrices)
    if (c.reported?.withdrawn) return endCall(c,'Withdrawn')
    verifyVendorPrice(c)
    if (c.vendorPriceVerified) return endCall(c,c.reason)
    return endCall(c,c.liveQuote?.phase==='over_limit'?'Above your limit':
      c.closing?'Spoken total · unverified':c.reported?.quoted || c.reported?.opening?'Recorded by agent · unverified':
      c.liveQuote?'No verified agreement':'No quote recorded. Review the conversation.')
  }
  c.priceRetries=0
  c.progress='Reviewing transcript'
  c.reviewStatus='Reviewing'
  try {
    const audit=await analyze(c.turns,run.brief)
    if (run.signal.aborted) return
    reconcile(c,run.brief,audit)
    const q=c.liveQuote
    if (c.stage==='quoted' && run.brief.goal!=='availability' && (!q || q.phase!=='confirmed' ||
        q.interaction!==c.interaction || q.amount!==c.total || q.slot!==(c.slot||''))) c.mismatch=true
    if (c.expires && q?.until) c.expires=Math.min(c.expires,q.until)
    if (c.mismatch) c.progress='Transcript conflict · review'
    c.reviewStatus='Sarvam 105B'
    if (audit.voicemail) item.outcome='Voicemail'
  } catch {
    c.reviewStatus='Review unavailable'
    endCall(c,'Transcript needs review')
  }
}

function analytics(config) {
  return 'analytics/v1/'+[config.org,config.workspace,config.app].join('/')+'/'
}

async function readPrices(get,id) {
  const trace=await get('traces/'+encodeURIComponent(id))
  if (trace?.interaction_id===id && trace.turns?.some(t=>t.events?.some(e=>
    e.event_type==='ServerToolEvent.record_quote' && ['void','opt_out'].includes(e.input?.args?.event))))
    return {withdrawn:true}
  return tracePrices(trace,id)
}

// Only look up an attempt belonging to a stored campaign. Never take a
// provider interaction ID or phone number from a dashboard request.
async function historyInteraction(row,index) {
  const call=row?.calls[index]
  if (!call?.attemptId) throw Error('No recorded attempt for this vendor.')
  const missing=[]
  const config={...workspaceSettings(missing),app:setting('VOICE_AGENT')}
  if (missing.length || !/^[\w-]+$/.test(config.app||'')) throw Error('Check the Voice Agents analytics configuration.')
  const signal=AbortSignal.timeout(30000)
  const get=async path=>(await request(config,analytics(config)+path,null,signal)).json()
  let id=call.interactionId
  if (!id) {
    const when=call.attempts?.find(a=>a.id===call.attemptId)?.started
    const started=when && Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(when)?when:when+'Z')
    const time=Number.isFinite(started)?started:row.created
    const query=new URLSearchParams({start_datetime:new Date(time-60000).toISOString(),
      end_datetime:new Date(Math.min(Date.now(),time+600000)).toISOString(),limit:'100'})
    const page=await get('attempts?'+query)
    id=page.items?.find(a=>a.attempt_id===call.attemptId)?.interaction_id
  }
  if (!id) throw Error('Conversation unavailable for this attempt.')
  return {get,id}
}

export async function historyPrices(row,index) {
  const {get,id}=await historyInteraction(row,index)
  return {interactionId:id,...await readPrices(get,id)}
}

export async function historyConversation(row,index) {
  const {get,id}=await historyInteraction(row,index)
  const transcript=await get('transcripts/'+encodeURIComponent(id))
  if (transcript.interaction_id!==id || !transcript.messages?.length) throw Error('Transcript unavailable. Try again later.')
  const turns=conversation(transcript.messages,'Vendor')
  const {opening,quoted,closing,detail}=row.calls[index]
  return {turns,prices:{opening,quoted,closing,detail}}
}

export async function historyOffers(row) {
  const offers=row.calls.map((call,index)=>{
    const {opening}=call
    const reported=call.verified??call.closing??call.quoted
    const priceOnly=call.verificationSource==='vendor_statement'
    const eligible=!priceOnly && call.outcome==='Answered' && call.verified>0 && (!row.ceiling || call.verified<=row.ceiling)
    return {
      name:'Vendor '+String.fromCharCode(65+index),stage:call.outcome,
      opening,reported,total:eligible?call.verified:null,slot:call.slot,
      receipt:{hiddenChargesCaught:call.fees||[]},
      reason:eligible?'':call.outcome!=='Answered'?call.outcome:priceOnly?'Verified quote, reconfirm terms':call.verified?'Above your limit':'Unverified offer'
    }
  })
  if (!offers.some(o=>o.total || o.reported || o.opening)) throw Error('No recorded prices to analyse in this campaign.')
  return offers
}

export async function sync(run,config) {
  if (run.syncing || (!run.cohort && !run.calls.some(c=>c.attemptId)) || run.signal.aborted) return
  const open=run.calls.filter(c=>c.stage==='dialing')
  const pending=run.calls.filter(c=>c.priceRetries>0 && c.stage==='closed')
  if (!open.length && !pending.length) return
  run.syncing=true
  try {
    const query=new URLSearchParams({start_datetime:new Date(run.created-60000).toISOString(),
      end_datetime:new Date().toISOString(),limit:'100'})
    const get=async path=>(await request(config,analytics(config)+path,null,run.signal)).json()
    await Promise.all(pending.map(c=>recoverLivePrices(c,id=>readPrices(get,id))))
    if (!open.length) {
      run.notice=run.calls.some(c=>c.priceRetries>0)?'Checking recorded prices':'Call review complete'
      return
    }
    if (run.processing) {
      const path=campaignPath(config)+'/cohorts/'+encodeURIComponent(run.cohort)
      const info=await (await request(config,path,null,run.signal)).json()
      if (info.status==='failed'||info.result?.rejected_records>=run.calls.length) {
        run.notice='Cohort rejected · see campaign validation results'
        for (const c of open) endCall(c,'Contact rejected')
        return
      }
      if (info.status!=='completed') {
        run.notice='Sarvam is validating the contact list'
        return
      }
      run.processing=false
      run.rejected=info.result?.rejected_records||0
    }
    if (run.cohort) query.set('filter_conditions',JSON.stringify([{field:'cohort_id',operator:'equals',value:run.cohort}]))
    const payload=await get('attempts?'+query)
    const items=Array.isArray(payload?.items)?payload.items:[]
    const updates=await Promise.allSettled(open.map(async c=>{
      const matches=!run.cohort ? items.filter(a=>c.attemptId && a.attempt_id===c.attemptId) :
        items.filter(a=>a.campaign_id===config.campaign && a.cohort_id===run.cohort &&
        a.user_identifier===c.remoteId)
      matches.sort((a,b)=>(Number(a.retry_attempt)||0)-(Number(b.retry_attempt)||0) ||
        String(a.attempted_at||a.start_datetime).localeCompare(String(b.attempted_at||b.start_datetime)))
      for (const older of matches.slice(0,-1)) if (older.attempt_id) recordAttempt(c,older)
      const attempt=matches.at(-1)
      if (attempt) await applyAttempt(run,c,attempt,id=>get('transcripts/'+encodeURIComponent(id)),review,id=>readPrices(get,id))
      else if (!c.liveQuote && Date.now()-run.created>10*60000) endCall(c,'No result after 10 min · check call logs')
    }))
    if (updates.some(result=>result.status==='rejected')) {
      run.notice='Some call details are delayed. Checking again in 10 seconds.'
      return
    }
    run.notice=run.uncertain?'Some submissions are uncertain. Check Sarvam call logs before retrying.':run.rejected?'Some contacts rejected · check Sarvam campaign':
      run.calls.some(c=>c.stage==='dialing')?'Waiting for call results · checking every 10 seconds':
      run.calls.some(c=>c.priceRetries>0)?'Checking recorded prices':'Call review complete'
  } catch {
    run.notice='Analytics delayed · check Voice Agents dashboard'
  } finally {run.syncing=false}
}
