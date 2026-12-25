// All prices are whole-job INR. A missing amount is different from an included fee.
export function reconcile(c,b,audit) {
  c.audit=audit
  if (audit.voicemail) {
    c.stage='closed'
    c.reason='Voicemail'
    return
  }
  if (c.phone) {
    const vendor=c.turns.findLastIndex(t=>t.speaker===c.name)
    const quoted=audit.confirmed && vendor===c.turns.length-1 && vendor>0 &&
      audit.final>0 && audit.final<=100000 && audit.initial>0 && audit.initial<=100000
    if (!quoted) {
      c.stage='closed'
      c.reason='No verified agreement'
      return
    }
    c.opening=audit.initial
    c.total=audit.final
    c.stage='quoted'
    c.proof=vendor
    c.expires=Math.min(c.finished+1800000,Date.parse(b.date+'T'+b.start+':00+05:30'))
  }
  if (c.stage==='quoted' && (!audit.confirmed || audit.final!==c.total || audit.initial!==c.opening))
    c.mismatch=true
  if (audit.earliestSlot && /^([01]\d|2[0-3]):[0-5]\d$/.test(audit.earliestSlot)) {
    if (audit.earliestSlot<b.start || audit.earliestSlot>=b.end || c.slot && c.slot!==audit.earliestSlot)
      c.mismatch=true
    else c.slot=audit.earliestSlot
  }
  if (c.phone && c.total<c.opening && audit.dropTurn>=0 &&
      c.turns[audit.dropTurn]?.speaker===c.name) c.drop=audit.dropTurn
}

export function receipt(c,b) {
  const confirmed=c.stage==='quoted' && !c.mismatch
  const fees=[...(c.fees||[])]
  for (const [field,label] of [['visiting','visiting'],['gst','GST'],['parts','parts'],['other','other']]) {
    const value=c.audit?.[field]
    if (value && !fees.some(f=>f.type===label)) fees.push({type:label,amount:value>0?value:null})
  }
  return {
    initialQuote:c.opening??null, finalQuote:confirmed?c.total:null,
    hiddenChargesCaught:fees, earliestSlot:confirmed && c.slot ? b.date+' '+c.slot+' IST':null,
    confirmedWindow:confirmed ? b.date+' '+b.start+'–'+b.end+' IST':null,
    savedRupees:confirmed && c.opening ? Math.max(0,c.opening-c.total):null,
    priceDropTurn:confirmed && c.total<c.opening ? c.drop??null:null,
    analysis:c.reviewStatus||'Negotiation policy'
  }
}
