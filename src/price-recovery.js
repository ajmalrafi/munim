import {historyPrices} from './sarvam/campaign.js'

function missing(row,call) {
  return row.goal!=='availability' && call.outcome==='Answered' && call.attemptId &&
    !['Opted out','Withdrawn','Transcript conflict'].includes(call.detail) &&
    (call.opening==null || (call.quoted==null && call.verified==null))
}

// Work exclusively on raw stored reports. Never write the masked demo response
// back to storage or treat trace evidence as a verified agreement.
export function priceRecovery(store,monitored,lookup=historyPrices) {
  const pending=new Map(),cooldown=new Map()
  async function recover(row) {
    const results=await Promise.all(row.calls.map(async (call,index)=>{
      if (!missing(row,call)) return
      try { return await lookup(row,index) } catch { return null }
    }))
    if (!results.some(p=>p?.opening || p?.quoted)) return row
    // The lookup may take seconds. Re-read before merging to preserve newer
    // callback values and reject results belonging to a superseded attempt.
    const latest=await store.get(row.id)
    if (!latest || monitored(row.id)) return latest||row
    let changed=false
    for (const [i,p] of results.entries()) {
      const call=latest.calls[i]
      if (!p || !call || !missing(latest,call) || call.attemptId!==row.calls[i].attemptId ||
          (call.interactionId && call.interactionId!==p.interactionId)) continue
      if (!(call.opening==null && p.opening || call.quoted==null && p.quoted)) continue
      call.interactionId??=p.interactionId
      call.opening??=p.opening??null
      call.quoted??=p.quoted??null
      if (!call.verified && !call.closing && !['Above limit','Above your limit'].includes(call.detail))
        call.detail='Recorded by agent · unverified'
      changed=true
    }
    if (changed) await store.save(latest)
    return latest
  }

  async function repair(row) {
    const {id}=row
    if (monitored(id) || !row.calls.some(c=>missing(row,c))) return row
    if (!pending.has(id)) {
      if (cooldown.get(id)>Date.now()) return row
      const work=recover(row).catch(()=>{
        console.warn('Campaign price recovery could not save results. Will retry.')
        return row
      }).finally(()=>{
        pending.delete(id)
        cooldown.set(id,Date.now()+30000)
        if (cooldown.size>1000) cooldown.delete(cooldown.keys().next().value)
      })
      pending.set(id,work)
    }
    // Guest presentation removes provider identifiers from its copy.
    return structuredClone(await pending.get(id))
  }

  // Recheck just the incomplete campaign when analytics lags behind live polling.
  function schedule(row,remaining=2) {
    if (!remaining || !row.calls.some(c=>missing(row,c))) return
    const id=row.id
    setTimeout(async()=>{
      try {
        const current=await store.get(id)
        if (current) schedule(await repair(current),remaining-1)
      } catch { schedule(row,remaining-1) }
    },60000).unref()
  }

  async function scan() {
    let offset=0
    do {
      const page=await store.list(offset)
      for (const row of page.items) {
        if (!monitored(row.id)) schedule(await repair(row))
      }
      offset=page.next
    } while (offset!=null)
  }
  return {repair,scan,schedule}
}
