export function todayIST() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0,10)
}

export function money(value) {
  return '₹' + value.toLocaleString('en-IN')
}

export function validateBrief(input) {
  const {locality,date,start,end,target,ceiling,units=1,gasCheck=false,count=3} = input
  if (!Number.isInteger(units)||units<1||units>10 || typeof gasCheck!=='boolean')
    throw Error('Choose 1–10 split ACs and review the gas check.')
  if (![3,4,5].includes(count)) throw Error('Choose three to five vendors.')
  if (typeof locality !== 'string' || !/^[\p{L}\p{M}\d ,.-]{2,70}$/u.test(locality.trim()))
    throw Error('Enter a locality, e.g. Indiranagar.')
  const time = /^([01]\d|2[0-3]):[0-5]\d$/
  const slot = Date.parse(date+'T'+start+':00+05:30')
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !time.test(start) || !time.test(end) ||
      !(slot > Date.now()) || new Date(slot+330*60000).toISOString().slice(0,10)!==date || start >= end)
    throw Error('Choose a future window on one day in IST.')
  if (![target,ceiling].every(n=>Number.isInteger(n) && n>=0 && n<=100000) || ceiling && ceiling<target)
    throw Error('Use whole rupees up to ₹1,00,000. Keep the limit at or above your target.')
  return {locality:locality.trim(),date,start,end,target,ceiling,units,gasCheck,count}
}

export function scope(b) {
  return `${b.locality}, ${b.date}, ${b.start}–${b.end} IST · ${b.units} split AC wet service${b.gasCheck?" + gas pressure check":""} · indoor + outdoor, labour, travel and tax included. Gas refill, parts and repairs need separate approval.`
}

export function ask(call, stage, text) {
  call.stage = stage
  call.turns.push({speaker:'Munim',text,time:Date.now()})
}

export function join(call, b) {
  call.consent = Date.now()
  const day = new Date(b.date).toLocaleDateString('hi-IN',{day:'numeric',month:'long',timeZone:'Asia/Kolkata'})
  call.terms = `${b.locality} में ${day}, ${b.start} से ${b.end} के बीच ${b.units} split AC की wet service${b.gasCheck?" और gas pressure check":""}, indoor और outdoor दोनों। Labour, travel और tax शामिल। Gas refill, parts और repair अलग मंज़ूरी पर`
  ask(call,'opening',`नमस्ते, मैं मुनीम, ग्राहक का AI assistant हूँ। ${call.terms}। सभी units मिलाकर कितना पड़ेगा जी?`)
}

export const active = ['opening','probe','counter','readback']
export function endCall(call, reason) {
  call.stage = 'closed'
  call.reason = reason
}

export function negotiate(call, b, facts, turn, now=Date.now()) {
  const {intent,total} = facts
  const stage = call.stage
  const index=call.turns.length
  call.turns.push(turn)
  if (facts.fee && facts.fee!=='none') {
    call.fees ??= []
    call.fees.push({type:facts.fee,amount:facts.feeAmount>0?facts.feeAmount:null,index})
  }
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(facts.slot)) {
    if (facts.slot<b.start || facts.slot>=b.end) facts.uncertain=true
    else call.slot=facts.slot
  }
  if (intent==='decline') return endCall(call,'Vendor declined')
  if (stage==='readback' && intent==='yes' && !facts.uncertain && total===0 &&
      /^(yes|haan|han|ji|हाँ|हां|जी|confirm|confirmed|पक्का|ok|okay|सही)(\s+(yes|haan|ji|हाँ|हां|जी|confirm|confirmed|पक्का|है|सही|बिल्कुल|कर दो))*$/iu.test(turn.text.replace(/[.,!।]/g,'').trim())) {
    call.expires = Math.min(now+30*60000, Date.parse(b.date+'T'+b.start+':00+05:30'))
    call.proof = call.turns.length-1
    call.stage = 'quoted'
    return
  }
  if (call.turns.length>=17) return endCall(call,'Unclear terms · review required')
  if (stage==='probe' && intent==='yes' && !facts.uncertain && !total && call.total) {
    return counter(call,b)
  }
  if (stage==='counter' && intent==='firm' && !facts.uncertain && !total) {
    return readback(call)
  }
  if (facts.uncertain || !['firm','offer'].includes(intent) || !Number.isInteger(total) || total<1 || total>100000) {
    delete call.total
    delete call.drop
    // Once terms are disputed a bare yes can no longer prove the earlier amount.
    return ask(call,'probe','एक बार साफ़ कर दीजिए, उसी समय और पूरे काम का travel और tax समेत final total कितने रुपये होगा?')
  }
  if (call.total && total<call.total) call.drop=index
  if (call.total && total>call.total) delete call.drop
  call.opening ??= total
  call.total = total
  call.firm=intent==='firm'
  if (stage==='opening') {
    return ask(call,'probe',`जी, ${total} रुपये में सभी AC, visiting, GST और labour included हैं? Parts बिना पूछे नहीं लगेंगे? सबसे जल्दी किस time आ पाएँगे? Extra है तो पूरा total बताइए।`)
  }
  if (stage==='readback') return readback(call)
  counter(call,b)
}

function counter(call,b) {
  const total=call.total
  if (!call.firm && call.counters<2 && (b.target ? total>b.target : !call.counters)) {
    call.counters++
    const question = b.target ? `क्या सब मिलाकर ${b.target} रुपये में हो सकता है?` : 'सब मिलाकर आपका best rate क्या होगा?'
    ask(call,'counter',call.counters===1 ? `जी, ${total} रुपये। ${question}` : `थोड़ा और adjust कर पाएँगे? ${question}`)
    return
  }
  readback(call)
}

function readback(call) {
  ask(call,'readback',`${call.terms}। ${call.slot ? call.slot+" बजे, " : ""}पूरे ${call.total} रुपये, कोई extra charge नहीं, अगले तीस मिनट तक quote valid। पक्का है? कृपया हाँ कहें या नया total बताएं।`)
}

export function eligibility(call,b,now=Date.now()) {
  if (call.stage!=='quoted') return call.reason || 'Awaiting agreement'
  if (call.mismatch) return 'Transcript conflict · review'
  if (call.expires<=now) return 'Offer expired'
  if (b.ceiling && call.total>b.ceiling) return 'Above your limit'
  if (!call.turns[call.proof]?.text) return 'Missing evidence'
  return ''
}

export function book(run,call,revision) {
  if (run.booking && run.booking.status!=='declined') {
    if (run.booking.id===call.id && run.booking.revision===revision) return
    throw Error('There is already a booking for this request.')
  }
  if (call.proof!==revision || eligibility(call,run.brief)) throw Error('Offer unavailable. Refresh quotes.')
  run.booking = {id:call.id, revision, price:call.total, status:'pending',time:Date.now()}
}

export function decide(run,call,accept) {
  const booking = run.booking
  if (booking?.id!==call.id || booking.status!=='pending') throw Error('No pending request.')
  if (accept && eligibility(call,run.brief)) throw Error('Quote expired.')
  booking.status = accept ? 'confirmed' : 'declined'
  booking.resolved = Date.now()
  if (!accept) endCall(call,'Booking declined or terms changed')
}
