import {validSlot,deadline,maxPrice} from './policy.js'
// All prices are whole-job INR. A missing amount is different from an included fee.
export function reconcile(c,b,audit) {
  c.audit=audit
  if (audit.voicemail) {
    c.stage='closed'
    c.reason='Voicemail'
    return
  }
  if (b.goal==='availability') {
    const index=audit.answerTurn
    if (c.phone && ['available','unavailable'].includes(audit.availability) &&
        c.turns[index]?.speaker===c.name && index>0) {
      c.stage='answered'
      c.availability=audit.availability
      c.proof=index
    } else if (c.phone) {
      c.stage='closed'
      c.reason='Availability unclear'
    }
    return
  }
  if (c.phone) {
    // A sign-off or answer about sharing the price may follow the actual agreement.
    const vendor=audit.acceptTurn
    const evidence=Number.isInteger(vendor) && vendor>0 && c.turns[vendor]?.speaker===c.name &&
      c.turns[vendor-1]?.speaker==='Munim'
    const quoted=audit.confirmed && evidence &&
      audit.final>0 && audit.final<=maxPrice && audit.initial>0 && audit.initial<=maxPrice
    if (!quoted) {
      c.stage='closed'
      c.reason='No verified agreement'
      return
    }
    c.opening=audit.initial
    c.total=audit.final
    c.stage='quoted'
    c.proof=vendor
    c.expires=Math.min(c.finished+1800000,deadline(b))
  }
  if (c.stage==='quoted' && (!audit.confirmed || audit.final!==c.total || audit.initial!==c.opening))
    c.mismatch=true
  if (b.start) {
    if (!validSlot(b,audit.earliestSlot) || c.slot && c.slot!==audit.earliestSlot || !c.phone && !c.slot) c.mismatch=true
    else {
      c.slot=audit.earliestSlot
      if (c.expires) c.expires=Math.min(c.expires,deadline(b,c.slot))
    }
  }
  if (c.phone && c.total<c.opening && audit.dropTurn>=0 &&
      c.turns[audit.dropTurn]?.speaker===c.name) c.drop=audit.dropTurn
}

export function receipt(c,b) {
  const confirmed=c.stage==='quoted' && !c.mismatch && (!b.start || validSlot(b,c.slot))
  const fees=(c.fees||[]).map(f=>({...f}))
  for (const [field,label] of [['visiting','visiting'],['gst','GST'],['parts','parts'],['other','other']]) {
    const value=c.audit?.[field]
    if (!value) continue
    const existing=fees.find(f=>f.type===label)
    if (!existing) fees.push({type:label,amount:value>0?value:null})
    else if (value>0 && !existing.amount) existing.amount=value
  }
  return {
    initialQuote:c.opening??null, finalQuote:confirmed?c.total:null,
    hiddenChargesCaught:fees, earliestSlot:confirmed && b.start && c.slot ? b.date+' '+c.slot+' IST':null,
    confirmedWindow:confirmed && b.start ? b.date+' '+b.start+'–'+b.end+' IST':null,
    savedRupees:confirmed && c.opening ? Math.max(0,c.opening-c.total):null,
    priceDropTurn:confirmed && c.total<c.opening ? c.drop??null:null,
    analysis:c.reviewStatus||'Negotiation policy'
  }
}
