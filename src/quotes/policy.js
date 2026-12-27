export function todayIST() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0,10)
}

export function money(value) {
  return '₹' + value.toLocaleString('en-IN')
}

export const maxPrice=100000000
export const PERSONAS = new Set(['polite','balanced','desi_uncle'])

export function deadline(b,time=b.start) {
  return b.date ? Date.parse(b.date+'T'+(time||'23:59')+':00+05:30') : Infinity
}

function sanitizeAnchor(anchor) {
  if (!anchor || typeof anchor !== 'object') return null
  const total = Math.round(Number(anchor.total) || 0)
  if (!Number.isInteger(total) || total < 1 || total > maxPrice) return null
  return {
    total,
    summary: typeof anchor.summary === 'string' ? anchor.summary.trim().slice(0, 200) : '',
    vendor: typeof anchor.vendor === 'string' ? anchor.vendor.trim().slice(0, 80) : '',
    date: typeof anchor.date === 'string' ? anchor.date.trim().slice(0, 40) : '',
    items: Array.isArray(anchor.items) ? anchor.items.slice(0, 12) : []
  }
}

export function validateBrief(input) {
  // Sessions submitted by the original AC form still carry structured service fields.
  if (input.request===undefined && (input.locality || 'units' in input)) return legacyBrief(input)
  const {request,locality='',date='',start='',end='',target=0,ceiling=0,count=3,goal='quote',persona='balanced',anchor=null}=input
  if (!['availability','quote','bargain'].includes(goal)) throw Error('Choose a request goal.')
  if (!Number.isInteger(count)||count<1||count>5) throw Error('Choose one to five vendors.')
  if (typeof request!=='string'||!request.trim()||request.length>600)
    throw Error('Say or type what you want Munim to ask.')
  if (typeof locality!=='string'||locality.length>100) throw Error('Check the location.')
  const safePersona = PERSONAS.has(persona) ? persona : 'balanced'
  const b={request:request.trim(),goal,persona:safePersona,locality:locality.trim(),date,start,end,count,target,ceiling}
  if (typeof input.requestLanguage==='string' && /^[a-z]{2}(?:-IN)?$/i.test(input.requestLanguage))
    b.requestLanguage=input.requestLanguage
  const cleanAnchor = sanitizeAnchor(anchor)
  if (cleanAnchor) b.anchor = cleanAnchor
  const time=/^([01]\d|2[0-3]):[0-5]\d$/
  if (![date,start,end].every(v=>typeof v==='string') ||
      (start||end) && (!date||!time.test(start)||!time.test(end)||start>=end))
    throw Error('For a time window include a date and both times. Otherwise describe timing in your request.')
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date)||!(deadline(b)>Date.now())||
      new Date(deadline(b)+330*60000).toISOString().slice(0,10)!==date))
    throw Error('Check the requested date in India.')
  if (![target,ceiling].every(n=>Number.isInteger(n)&&n>=0&&n<=maxPrice)||ceiling&&target>ceiling)
    throw Error('Use whole rupees up to ₹10 crore. Keep your private limit at or above your target.')
  if (goal==='availability') {
    b.target=0
    b.ceiling=0
  }
  if (goal!=='bargain') b.target=0
  return b
}

function legacyBrief(input) {
  const {locality,date,start,end,target,ceiling,units=1,gasCheck=false,count=3,persona='balanced'} = input
  if (!Number.isInteger(units)||units<1||units>10 || typeof gasCheck!=='boolean')
    throw Error('Choose 1–10 split ACs and review the gas check.')
  if (!Number.isInteger(count) || count<1 || count>5) throw Error('Choose one to five vendors.')
  if (typeof locality !== 'string' || !/^[\p{L}\p{M}\d ,.-]{2,70}$/u.test(locality.trim()))
    throw Error('Enter a locality, e.g. Indiranagar.')
  const time = /^([01]\d|2[0-3]):[0-5]\d$/
  const slot = Date.parse(date+'T'+start+':00+05:30')
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !time.test(start) || !time.test(end) ||
      !(slot > Date.now()) || new Date(slot+330*60000).toISOString().slice(0,10)!==date || start >= end)
    throw Error('Choose a future window on one day in IST.')
  if (![target,ceiling].every(n=>Number.isInteger(n) && n>=0 && n<=100000) || ceiling && ceiling<target)
    throw Error('Use whole rupees up to ₹1,00,000. Keep the limit at or above your target.')
  return {locality:locality.trim(),date,start,end,target,ceiling,units,gasCheck,count,persona:PERSONAS.has(persona)?persona:'balanced'}
}

export function agentScope(b) {
  const goals={availability:'Check availability only. Do not ask for a price.',quote:'Collect a quote without bargaining.',bargain:'Negotiate a nonbinding quote. On this call, check all charges and use the counter tool to seek a lower total even if the first price is good. Respect a firm price or refusal. Confirm the final total.'}
  const anchorNote = b.anchor?.total ? ` Past invoice benchmark: ${money(b.anchor.total)} all-inclusive.` : ''
  const tone=b.goal==='bargain' ? ' Tone: '+(PERSONAS.has(b.persona)?b.persona:'balanced')+'.' : ''
  const facts=b.request ? [
    'Request: '+b.request,
    b.locality && 'Location: '+b.locality,
    b.date && 'Date: '+b.date,
    b.start && 'Time window: '+b.start+'–'+b.end+' IST'
  ].filter(Boolean).join(' · ') : scope(b)
  return goals[b.goal||'bargain']+tone+' '+facts+anchorNote
}

export function scope(b) {
  if (b.request) return [b.request,b.locality,b.date,b.start && b.start+'–'+b.end+' IST'].filter(Boolean).join(' · ')
  return `${b.locality}, ${b.date}, ${b.start}–${b.end} IST · ${b.units} split AC wet service${b.gasCheck?" + gas pressure check":""} · indoor + outdoor, labour, travel and tax included. Gas refill, parts and repairs need separate approval.`
}

export function ask(call, stage, text) {
  call.stage = stage
  call.turns.push({speaker:'Munim',text,time:Date.now()})
}

export function join(call, b) {
  call.consent = Date.now()
  if (b.request) {
    call.terms=scope(b)
    const question=b.goal==='availability'?'Kya yeh available hai ji? Stock aur delivery bata dijiye.':'Sab milakar kitna charge lagega ji?'
    return ask(call,'opening','Namaste ji, main Munim, customer ka AI assistant bol raha hoon. '+call.terms+'. '+question)
  }
  const day = new Date(b.date).toLocaleDateString('hi-IN',{day:'numeric',month:'long',timeZone:'Asia/Kolkata'})
  call.terms = `${b.locality} mein ${day}, ${b.start} se ${b.end} ke beech ${b.units} split AC ki wet service${b.gasCheck?" aur gas check":""}, labour, travel aur tax sahit`
  ask(call,'opening',`Namaste ji, main Munim, customer ka AI assistant bol raha hoon. ${call.terms}. Sab milakar kitna charge lagega ji?`)
}

export const active = ['opening','probe','counter','readback']
export function endCall(call, reason) {
  call.stage = 'closed'
  call.reason = reason
}

// A standalone yes can answer a price probe or a readback. Additional words,
// amounts, conditions and questions must still go through interpretation.
const affirmatives = new Set([
  'yes','haan','हाँ','हां','होय','হ্যাঁ','હા','ஆம்','ஆமாம்','అవును','ಹೌದು','അതെ','ਹਾਂ','ହଁ','হয়','ہاں'
].map(word=>word.normalize()))

export function isBareYes(text) {
  return affirmatives.has(text.trim().normalize().toLowerCase().replace(/[.!।۔]+$/u,'').trim())
}

const confirmText = /^(yes|haan|han|hanji|haanji|ji|हाँ|हां|हाँजी|हांजी|जी|confirm|confirmed|पक्का|ok|okay|done|सही|ठीक|theek|thik|बिल्कुल|bilkul|हो|होय|হ্যাঁ|હા|ஆமாம்|சரி|అవును|సరే|ಹೌದು|ಸರಿ|ശരി|അതെ)(\s+(yes|haan|han|hanji|haanji|ji|हाँ|हां|जी|confirm|confirmed|पक्का|है|सही|ठीक|theek|thik|बिल्कुल|bilkul|कर दो|done|हो|होय|হ্যাঁ|હા|ஆமாம்|சரி|అవును|సరే|ಹೌದು|ಸರಿ|ശരി|₹?\d[\d,]*))*$/iu

export function negotiate(call, b, facts, turn, now=Date.now(), peerLowest=0) {
  const {intent,total} = facts
  const prism = turn.prism || null
  const stage = call.stage
  const index=call.turns.length
  call.turns.push(turn)
  if (facts.fee && facts.fee!=='none') {
    call.fees ??= []
    call.fees.push({type:facts.fee,amount:facts.feeAmount>0?facts.feeAmount:null,index})
  }
  if (b.goal==='availability') {
    if (intent==='decline') return endCall(call,'Vendor declined')
    if (['available','unavailable'].includes(intent) && !facts.uncertain) {
      call.availability=intent
      call.proof=index
      call.stage='answered'
      return
    }
    if (index>3) return endCall(call,'Availability unclear')
    return ask(call,'probe','Kya aap is request ki availability confirm kar sakte hain ji?')
  }
  if (intent==='decline') return endCall(call,'Vendor declined')
  const confirmsPrice = intent==='yes' && !facts.uncertain && (!total || total===call.total)
  if (b.start && facts.slot) {
    if (!validSlot(b,facts.slot) || deadline(b,facts.slot)<=now) {
      delete call.slot
      if (call.total && confirmsPrice && call.turns.length<17) return askForTime(call,b)
    } else if (call.slot!==facts.slot) {
      call.slot=facts.slot
      if (stage==='readback' && confirmsPrice) return readback(call,b)
    }
  }
  if (call.awaitingTime) {
    delete call.awaitingTime
    if (confirmsPrice) {
      if (call.turns.length>=17) return endCall(call,'Time unclear · review required')
      return readback(call,b)
    }
  }
  const cleaned=turn.text.replace(/[.,!।]/g,'').trim()
  if (stage==='readback' && intent==='yes' && !facts.uncertain && (total===0 || total===call.total) &&
      (isBareYes(turn.text) || confirmText.test(cleaned))) {
    if (b.start && !validSlot(b,call.slot)) return askForTime(call,b)
    call.expires = Math.min(now+30*60000, deadline(b,call.slot))
    call.proof = call.turns.length-1
    call.stage = 'quoted'
    return
  }
  if (call.turns.length>=17) return endCall(call,'Unclear terms · review required')
  if (stage==='readback' && intent==='yes' && !facts.uncertain && !total && call.total) {
    return readback(call,b)
  }
  if (stage==='probe' && confirmsPrice && call.total) {
    if (prism?.feeRisk === 'high' && !call.prismProbed) {
      call.prismProbed = true
      return ask(call,'probe',`Confirm kar dijiye ji, ${call.total} rupay mein GST, visiting aur koi bhi extra charge included hai na?`)
    }
    return counter(call,b,prism,peerLowest)
  }
  if (stage==='counter' && intent==='firm' && !facts.uncertain && !total) {
    return readback(call,b)
  }
  if (facts.uncertain || !['firm','offer'].includes(intent) || !Number.isInteger(total) || total<1 || total>maxPrice) {
    delete call.total
    delete call.slot
    delete call.drop
    return ask(call,'probe','Sorry ji, sab charges aur GST milakar final total kitne rupay hoga ek baar phir bol denge?')
  }
  if (call.total && total<call.total) call.drop=index
  if (call.total && total>call.total) delete call.drop
  call.opening ??= total
  call.total = total
  call.firm=intent==='firm'
  if (stage==='opening') {
    if (b.request) return ask(call,'probe',`Achha, ${total} rupay mein GST, delivery ya visiting sab included hain na?`)
    return ask(call,'probe',`Achha, ${total} rupay mein visiting, GST aur labour sab included hai na? Sabse jaldi kis time aa payenge?`)
  }
  if (stage==='readback') return readback(call,b)
  counter(call,b,prism,peerLowest)
}

function counter(call,b,prism=null,peerLowest=0) {
  const total=call.total
  // P1 Sarvam Prism hard-floor guard: stop pushing if Prism detects vendor will not budge further.
  if (b.goal!=='quote' && prism?.hardFloor) {
    call.floorStopped = true
    readback(call,b)
    return
  }
  const anchorTotal = b.anchor?.total || 0
  const leverage = peerLowest > 0 && peerLowest < total && (!b.ceiling || peerLowest<=b.ceiling) ? peerLowest : 0
  const targetPrice = b.target || leverage || anchorTotal
  if (b.goal!=='quote' && !call.firm && call.counters<2 && (!call.counters || total>targetPrice && targetPrice>0)) {
    call.counters++
    const style = b.persona || 'balanced'
    let msg
    if (call.counters === 1 && leverage && (!b.target || b.target<=leverage)) {
      msg = style === 'desi_uncle'
        ? `Itna zyada thodi lagta hai ji, doosre vendor ne ${leverage} rupay bola hai. Aap ${b.target || leverage} rupay final kar dijiye.`
        : style === 'polite'
        ? `Ji, ek aur vendor ne ${leverage} rupay bataya hai same kaam ka. Kya aap ${b.target || leverage} rupay tak kar sakte hain?`
        : `Thoda zyada lag raha hai ji, doosre vendor ne ${leverage} rupay bola hai. Aap ${b.target || leverage} rupay tak kar denge kya?`
    } else if (call.counters === 1 && anchorTotal && total > anchorTotal && (!b.target || b.target<total) && (!b.ceiling || anchorTotal<=b.ceiling)) {
      const askAmount = b.target || anchorTotal
      msg = style === 'desi_uncle'
        ? `Pichla bill ${anchorTotal} rupay ka tha ji, itna zyada nahi chalega. Seedha ${askAmount} rupay final batao.`
        : style === 'polite'
        ? `Ji, pichla bill ${anchorTotal} rupay ka tha. Thoda adjust karke ${askAmount} rupay mein ho sakta hai kya?`
        : `Pichli baar bill ${anchorTotal} rupay ka tha ji. Thoda adjust karke ${askAmount} rupay laga dijiye na.`
    } else if (b.target && b.target<total) {
      msg = call.counters === 1
        ? (style === 'desi_uncle'
            ? `Itna zyada thodi lagta hai ji, regular kaam hai. Seedha ${b.target} rupay final karo.`
            : style === 'polite'
            ? `Achha ji, ${total} rupay. Kya sab milakar ${b.target} rupay mein ho sakta hai?`
            : `Thoda zyada lag raha hai ji. Sab milakar ${b.target} rupay tak ho jayega kya?`)
        : `Chaliye na aapka na mera, ${b.target} rupay final kar dete hain ji?`
    } else {
      msg = call.counters === 1
        ? (style === 'desi_uncle'
            ? `${total} rupay zyada hai ji, seedha apna final best rate batao.`
            : style === 'polite'
            ? `Achha ji, ${total} rupay. Thoda kam karke aapka best rate kya hoga?`
            : `Thoda zyada lag raha hai ji. Sab included rakhkar aapka best rate kya hoga?`)
        : 'Thoda aur adjust kar payenge ji? Best final rate bata dijiye.'
    }
    ask(call,'counter',msg)
    return
  }
  readback(call,b)
}

export function validSlot(b,slot) {
  return typeof slot==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(slot) &&
    slot>=b.start && slot<b.end
}

function askForTime(call,b) {
  call.awaitingTime=true
  ask(call,'probe',b.date+' ko '+b.start+' se '+b.end+' IST ke beech exact time kya hoga ji?')
}

function readback(call,b) {
  if (b.start && !validSlot(b,call.slot)) return askForTime(call,b)
  const timing=[b.date,call.slot && call.slot+' IST'].filter(Boolean).join(' ')
  ask(call,'readback',`Theek hai ji, ${timing ? timing+' ke liye ' : ''}sab milakar ${call.total} rupay final, koi extra charge nahi, 30 minute tak valid. Pakka samjhein? Haan bolein ya naya rate batayein.`)
}

export function eligibility(call,b,now=Date.now()) {
  if (call.stage==='answered') return call.availability==='available'?'Available':'Unavailable'
  if (call.stage!=='quoted') return call.reason || 'Awaiting agreement'
  if (call.mismatch) return 'Transcript conflict · review'
  if (b.start && !validSlot(b,call.slot)) return 'Waiting for a confirmed time'
  if (call.expires<=now) return 'Offer expired'
  if (b.ceiling && call.total>b.ceiling) return 'Above your limit'
  if (!call.turns[call.proof]?.text) return 'Missing evidence'
  return ''
}

export function book(run,call,revision) {
  if (run.brief.request && (run.brief.goal==='availability'||!run.brief.start))
    throw Error('This request collects information only.')
  if (run.booking && !['declined','expired'].includes(run.booking.status)) {
    if (run.booking.id===call.id && run.booking.revision===revision) return
    throw Error('There is already a booking for this request.')
  }
  if (call.proof!==revision || eligibility(call,run.brief)) throw Error('Offer unavailable. Refresh quotes.')
  run.booking = {id:call.id, revision, price:call.total, date:run.brief.date, slot:call.slot, status:'pending',time:Date.now()}
}

export function decide(run,call,accept) {
  const booking = run.booking
  if (booking?.id!==call.id || booking.status!=='pending') throw Error('No pending request.')
  if (accept && eligibility(call,run.brief)) throw Error('Quote expired.')
  booking.status = accept ? 'confirmed' : 'declined'
  booking.resolved = Date.now()
  if (!accept) endCall(call,'Booking declined or terms changed')
}
