import {mkdir,readdir,readFile,rename,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {receipt} from './quotes/receipt.js'

// Allowlist fields. Never persist the run (contains credentials, tokens and dialogue).
export function report(run) {
  const {request,locality,date,start,end,goal,target,ceiling,persona}=run.brief
  return {
    id:run.historyId,created:run.created,request:request||'Service enquiry',locality,date,start,end,goal,target,ceiling,persona,
    mode:run.config.single && run.calls.length===1?'Single call':'Campaign',
    campaign:run.config.campaign||null,cohort:run.cohort||null,
    status:run.uncertain?'Submission uncertain':run.interrupted?'Monitoring ended':
      run.calls.some(c=>c.stage==='dialing'||c.priceRetries>0)?'In progress':'Complete',
    calls:run.calls.map(c=>{
      const q=c.liveQuote, r=receipt(c,run.brief)
      const attempt=c.attempts?.at(-1)
      const verified=r.finalQuote!=null && q?.phase==='confirmed' && r.finalQuote===q.amount
      const outcome=c.reason==='Voicemail'?'Voicemail':attempt?.outcome||
        (q?'Answered':run.uncertain && !c.attemptId?'Submission uncertain':c.stage==='dialing'?'Pending':c.reason||'Unknown')
      return {
        number:run.config.numbers[c.id],outcome,attempts:(c.attempts||[]).map(a=>({...a})),
        duration:attempt?.duration??null,attemptId:attempt?.id||c.attemptId||null,
        interactionId:c.interaction||null,
        opening:q?.opening??r.initialQuote??c.reported?.opening??null,
        quoted:q?.amount??c.total??c.reported?.quoted??null,
        closing:c.closing??null,
        verified:verified?r.finalQuote:c.vendorPriceVerified?c.closing:null,
        verificationSource:verified?'confirmed_readback':c.vendorPriceVerified?'vendor_statement':null,
        savings:verified?r.savedRupees:null,
        slot:r.earliestSlot,fees:r.hiddenChargesCaught,availability:c.availability||null,
        detail:c.mismatch?'Transcript conflict':q?.phase==='over_limit'?'Above limit':
          q?.phase==='opt_out'?'Opted out':q?.phase==='void'?'Withdrawn':
          verified?'Verified quote':c.reason||c.progress||'Waiting for results'
      }
    })
  }
}

export function historyStore({url,key,render,dir='.munim-history'}) {
  const remote=Boolean(url && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) && key?.startsWith('sb_secret_'))
  const ready=remote||(!render && !url && !key)
  async function request(query,options={}) {
    const res=await fetch(new URL('/rest/v1/munim_campaigns'+query,url),{
      redirect:'error',signal:AbortSignal.timeout(8000),...options,
      headers:{apikey:key,'Content-Type':'application/json',...options.headers}
    })
    if (!res.ok) throw Error('History storage returned HTTP '+res.status)
    return res
  }
  function requireStorage() {
    if (!ready) throw Error('Configure SUPABASE_URL and SUPABASE_SECRET_KEY for campaign history.')
  }
  const pageSize=20
  return {
    ready,
    async save(value) {
      requireStorage()
      const created_at=new Date(value.created).toISOString()
      if (remote) {
        await request('?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},
          body:JSON.stringify({id:value.id,created_at,report:value})})
        return
      }
      await mkdir(dir,{recursive:true,mode:0o700})
      const target=join(dir,value.created+'-'+value.id+'.json')
      const temp=target+'.'+randomUUID()+'.tmp'
      await writeFile(temp,JSON.stringify(value),{mode:0o600})
      await rename(temp,target)
    },
    async get(id) {
      requireStorage()
      if (typeof id!=='string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return null
      let item
      if (remote) {
        const result=await request('?select=report&id=eq.'+id+'&limit=1')
        item=(await result.json())[0]?.report
      } else {
        await mkdir(dir,{recursive:true,mode:0o700})
        const file=(await readdir(dir)).find(f=>f.endsWith('-'+id+'.json'))
        if (file) item=JSON.parse(await readFile(join(dir,file),'utf8'))
      }
      return item?.id===id ? item : null
    },
    async list(offset=0) {
      requireStorage()
      if (!Number.isSafeInteger(offset)||offset<0) throw Error('Invalid history offset.')
      let rows
      if (remote) {
        const result=await request('?select=report&order=created_at.desc,id.desc&limit='+(pageSize+1)+'&offset='+offset)
        rows=(await result.json()).map(row=>row.report)
      } else {
        await mkdir(dir,{recursive:true,mode:0o700})
        const files=(await readdir(dir)).filter(f=>f.endsWith('.json')).sort().reverse()
        rows=await Promise.all(files.slice(offset,offset+pageSize+1).map(async f=>JSON.parse(await readFile(join(dir,f),'utf8'))))
      }
      return {items:rows.slice(0,pageSize),next:rows.length>pageSize?offset+pageSize:null}
    }
  }
}

// Serialize writes per run. A slow early acknowledgement must never overwrite a later quote.
export function trackHistory(run,store) {
  run.historyId=randomUUID()
  let pending=Promise.resolve(),last=''
  run.capture=()=>{
    const snapshot=report(run)
    const value=JSON.stringify(snapshot)
    pending=pending.then(async()=>{
      if (last===value) return true
      try {
        await store.save(snapshot)
        last=value
        run.historyError=false
        return true
      } catch {
        run.historyError=true
        return false
      }
    })
    return pending
  }
}
