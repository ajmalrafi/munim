import {randomUUID} from 'node:crypto'
import {setting,review} from './models.js'
import {agentScope,endCall} from '../quotes/policy.js'
import {reconcile} from '../quotes/receipt.js'
import {indianMobile} from '../../public/phone.js'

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
  if (config.single && selection.length!==1) throw Error('Choose one recipient for a single call.')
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
  return {job_scope:agentScope(run.brief),dial_ref:c.remoteId}
}

export async function launch(run,config) {
  const {numbers}=config
  if (config.single) {
    if (numbers.length!==1 || run.calls.length!==1) throw Error('A single call requires one contact.')
    const path='outbounds/v1/orgs/'+config.org+'/workspaces/'+config.workspace+'/outbounds'
    const payload={
      app_config:{
        app_id:config.app,app_version:config.version,app_type:'agent',
        connection_config:{connection_id:config.connection,agent_phone_number:config.caller},
        agent_variables:variables(run,run.calls[0]),
        app_overrides:{initial_bot_message:"Hello, I'm Munim, a customer's AI assistant. I have a short enquiry. The customer may listen to the recording. May I proceed and record?"}
      },
      user_config:{user_phone_number:numbers[0]}
    }
    // This POST dials immediately. Never retry an ambiguous submission.
    const result=await (await request(config,path,payload,run.signal)).json()
    if (!result.attempt_id) throw Error('Missing attempt ID. Check call logs before dialing again.')
    run.attemptId=result.attempt_id
    run.notice='Single call submitted · waiting for call results'
    return
  }
  const users=run.calls.map(c=>{
    return {user_identifier:c.remoteId,user_phone_number:numbers[c.id],
      app_variables:variables(run,c)}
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

export async function applyAttempt(run,c,a,loadTranscript,analyze=review) {
  if (c.stage!=='dialing'||c.processed===a.attempt_id || !a.attempt_id) return
  if (!a.end_datetime && !['busy','no_answer','failed'].includes(a.connectivity_status)) return
  const retries=Number(a.retry_attempt||0)
  if (retries < (c.retries||0)) return
  c.retries=retries
  const status=a.connectivity_status
  c.progress={busy:'Busy',no_answer:'No answer',connected:'Connected',failed:'Call failed'}[status]||'Unreachable'
  if (/voicemail|answering.machine/i.test([a.failure_reason,a.ended_by,a.disconnect_reason].join(' ')))
    return endCall(c,'Voicemail')
  if (status==='connected' && !a.interaction_id) {
    c.progress='Waiting for interaction ID'
    return
  }
  if (status!=='connected') {
    if (/retry|reschedule/i.test(a.next_action_status||'')) {
      c.progress+=' · retry scheduled'
      c.processed=a.attempt_id
    } else endCall(c,c.progress)
    return
  }
  const {messages}=await loadTranscript(a.interaction_id)
  if (!messages?.length) {
    c.progress='Waiting for transcript'
    return
  }
  c.turns=messages.filter(t=>['assistant','user'].includes(t.role) && typeof t.content==='string')
    .map(t=>({speaker:t.role==='user'?c.name:'Munim',text:t.content}))
  c.finished=Date.parse(/Z|[+-]\d\d:\d\d$/.test(a.end_datetime)?a.end_datetime:a.end_datetime+'Z')
  if (!Number.isFinite(c.finished)) return endCall(c,'Unknown call time')
  c.interaction=a.interaction_id
  if (run.brief.goal!=='availability' && c.liveQuote?.phase!=='confirmed') {
    // A spoken readback cannot replace missing tool evidence. Avoid billing
    // the customer for an AI review which cannot make this quote eligible.
    return endCall(c,c.liveQuote?.phase==='over_limit'?'Above your limit':
      c.liveQuote?'No verified agreement':'No quote callback received. Check agent tools and tunnel.')
  }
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
  if (run.syncing || (!run.cohort && !run.attemptId) || run.signal.aborted) return
  const open=run.calls.filter(c=>c.stage==='dialing')
  if (!open.length) return
  run.syncing=true
  try {
    const query=new URLSearchParams({start_datetime:new Date(run.created-60000).toISOString(),
      end_datetime:new Date().toISOString(),limit:'100'})
    const get=async path=>(await request(config,analytics(config)+path,null,run.signal)).json()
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
    if (!run.attemptId) query.set('filter_conditions',JSON.stringify([{field:'cohort_id',operator:'equals',value:run.cohort}]))
    const payload=await get('attempts?'+query)
    const items=Array.isArray(payload?.items)?payload.items:[]
    await Promise.all(open.map(async c=>{
      const attempt=run.attemptId ? items.find(a=>a.attempt_id===run.attemptId) :
        items.filter(a=>a.campaign_id===config.campaign && a.cohort_id===run.cohort &&
        a.user_identifier===c.remoteId).sort((a,b)=>(Number(b.retry_attempt)||0)-(Number(a.retry_attempt)||0))[0]
      if (attempt) await applyAttempt(run,c,attempt,id=>get('transcripts/'+encodeURIComponent(id)))
      else if (!c.liveQuote && Date.now()-run.created>10*60000) endCall(c,'No result after 10 min · check call logs')
    }))
    run.notice=run.rejected?'Some contacts rejected · check Sarvam campaign':
      run.calls.some(c=>c.stage==='dialing')?'Waiting for call results · checking every 10 seconds':'Call review complete'
  } catch {
    run.notice='Analytics delayed · check Voice Agents dashboard'
  } finally {run.syncing=false}
}
