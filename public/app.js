import {initLanguage, originalText, t} from './i18n.js'
import {capture} from './mic.js'

const $ = s=>document.querySelector(s)
const escape = value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const price = n=>n ? '₹'+n.toLocaleString('en-IN') : '—'
const at = t=>new Date(t).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const urlFor = token=>location.origin+'/#'+token
const last = c=>c.turns.length-1
const stages = {answered:'Answered',dialing:'Submitted · awaiting attempt',invited:'Waiting to join',opening:'Getting price',probe:'Checking fees',counter:'Negotiating',readback:'Checking terms',quoted:'Quote received',closed:'Ended'}
const isTalking = c=>['opening','probe','counter','readback'].includes(c.stage)
const names = ['Vendor A','Vendor B','Vendor C']
// Service anchors share the fragment with server-generated room UUIDs.
function roomToken() {
  const hash=location.hash.slice(1)
  return /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(hash) ? hash.toLowerCase() : ''
}
const token = roomToken()
const STACK_SERVICES = [
  ['dictate','Dictate'],
  ['saaras:v4','Saaras v4'],
  ['sarvam-105b','Sarvam 105B'],
  ['sarvam-prism','Sarvam Prism'],
  ['mayura:v1','Mayura / Translate'],
  ['document-ai','Document AI'],
  ['token-factory','Token Factory'],
  ['bulbul:v3','Bulbul v3'],
  ['voice-agents','Voice Agents'],
  ['content-studio','Content Studio']
]
let state, signature, recording, player, autoSpeak=false, working=false, micBusy=false, lastSpokenTurn=-1
let setupUsedModels=new Set(), billAnchor=null
const audioCache=new Map()

function notice(message='') {
  $('#error').textContent=message
  $('#error').hidden=!message
}

let currentStatus
function setStatus(text, ok=true) {
  currentStatus={text,ok}
  renderStatus()
}

function renderStatus() {
  const el=$('#status')
  el.textContent=navigator.onLine ? currentStatus?.text || '' : 'Offline'
  el.classList.toggle('off',!navigator.onLine || !currentStatus?.ok)
}

function markSetupModel(key) {
  const norm = key?.startsWith('dictate') ? 'dictate' : key==='sarvam-translate:v1' ? 'mayura:v1' : key
  if (norm) setupUsedModels.add(norm)
  document.querySelectorAll('#setupStack .svc').forEach(el=>{
    el.classList.toggle('active', setupUsedModels.has(el.dataset.svc))
  })
}

function renderStackBar(used=[]) {
  const set = new Set(used.map(k => k?.startsWith('dictate') ? 'dictate' : k==='sarvam-translate:v1' ? 'mayura:v1' : k))
  return `<div class="stackBar left" aria-label="Active Sarvam AI models">${STACK_SERVICES.map(([k,label])=>
    `<span class="svc ${set.has(k)?'active':''}">${label}</span>`
  ).join('')}</div>`
}

function updateWaveBars(container, levels) {
  if (!container) return
  const bars=container.querySelectorAll('i')
  if (!levels) {
    container.classList.remove('listening')
    bars.forEach(bar=>bar.style.removeProperty('--h'))
    return
  }
  container.classList.add('listening')
  bars.forEach((bar,i)=>{
    const v=levels[i % levels.length] ?? 0.12
    bar.style.setProperty('--h', Math.round(10 + v * 78) + 'px')
  })
}

async function api(path,body={},clip=false) {
  const blob=body instanceof Blob
  const res=await fetch('/'+path,{
    method:'POST',
    headers:{'X-Munim':'browser',Authorization:token,'Content-Type':blob?(body.type||'audio/wav'):'application/json'},
    body:blob ? body : JSON.stringify(body)
  })
  if (!res.ok) throw Error((await res.json()).error)
  return clip ? res.blob() : res.json()
}

function avatar(i) {
  return `<span class="avatar a${i}">${['A','B','C','D','E'][i]||'?'}</span>`
}

$('#guideButton').onclick=()=>$('#guide').showModal()

function goalName() {
  return $('[name=goal]:checked').closest('label').textContent.trim()
}

async function setup(config) {
  $('#setup').hidden=false
  $('.voiceStage').hidden=!config.configured
  $('#sarvamOpts').hidden=!config.configured
  const f=$('#brief').elements
  if (!config.configured) {
    $('#voiceSetupHint').hidden=false
    $('#voiceLang').disabled=true
    $('#billFile').disabled=true
    $('#chooseBill').disabled=true
    $('#loadVoices').disabled=true
    $('#cloneVoiceBtn').disabled=true
  }
  if (config.configured) {
    $('#retryBrief').onclick=()=>task(()=>interpretNote(),$('#retryBrief'))
    $('#retryAudio').onclick=()=>task(()=>recognizeNote(),$('#retryAudio'))
    $('#chooseBill').onclick=()=>$('#billFile').click()
    $('#billFile').onchange=e=>{
      const file=e.target.files?.[0]
      resetBill()
      if (file) task(()=>parseBillFile(file))
    }
    $('#clearBill').onclick=()=>resetBill()
    $('#loadVoices').onclick=()=>task(async()=>{
      $('#cloneStatus').textContent='Loading Content Studio voices…'
      const {voices}=await api('voices/list')
      const sel=$('#voiceOutput')
      sel.innerHTML='<option value="">Bulbul v3 · Shubh (Default)</option>' +
        voices.map(v=>`<option value="${escape(v.id)}">Cloned · ${escape(v.name)}${v.language?' ('+escape(v.language)+')':''}</option>`).join('')
      $('#cloneStatus').textContent=voices.length?`Loaded ${voices.length} Content Studio voice(s).`:'No saved cloned voices yet. Record a 12s clip below.'
    },$('#loadVoices'))
    $('#cloneVoiceBtn').onclick=()=>task(()=>cloneUserVoice($('#cloneVoiceBtn')))
  }
  $('#summary').oninput=()=>invalidateNote('Transcript edited. Interpret again to update the vendor request.')
  function clearRequestError() {
    f.request.removeAttribute('aria-invalid')
    $('#requestError').hidden=true
  }
  f.request.oninput=()=>{
    clearRequestError()
    pendingNote=false
    if (billAnchor) resetBill()
  }
  function updateGoal() {
    const stock=f.goal.value==='availability'
    $('#bookingHint').hidden=stock || $('#mode').value==='phone'
    $('#extras > small:last-child').hidden=stock
    $('#extras summary span').textContent=stock?'Location and timing':'Location, timing & budget'
    if (stock && billAnchor) resetBill()
    if (f.persona) { f.persona.disabled=f.goal.value!=='bargain'; f.persona.closest('label').hidden=f.persona.disabled }
    for (const el of [f.target,f.ceiling]) {
      el.disabled=stock || el===f.target && f.goal.value!=='bargain'
      el.closest('label').hidden=el.disabled
    }
  }
  for (const radio of f.goal) radio.onchange=updateGoal
  $('#brief').addEventListener('input',()=>{
    $('#count').textContent=f.request.value.length+' / '+f.request.maxLength
    if (f.request.value.trim()) clearRequestError()
  })
  updateGoal()
  for (const key of ['date','start','end','target','ceiling']) f[key].oninvalid=()=>{$('#extras').open=true}
  f.date.min=config.today
  f.request.setAttribute('aria-required','true')

  const rooms=()=>{$('#preview').innerHTML=names.map((name,i)=>`<div class="vendor row">${avatar(i)}<strong>${name}</strong><small>Room 0${i+1}</small></div>`).join('')}
  const {missing,contacts,cooldown}=config.phone
  const mode=$('#mode'), dial=$('#start'), agree=$('#consent')
  const desk=$('#preview').closest('section')
  const label=desk.querySelector('h2'), tag=desk.querySelector('.tag'), help=desk.querySelector('p')
  const intro=originalText(help)
  const tip=$('#preview').nextElementSibling
  const selected=()=>contacts.filter((c,i)=>$('#tester'+i)?.checked)
  let verified=false
  const loaded=Date.now()
  const remaining=()=>Math.ceil((cooldown-(Date.now()-loaded))/60000)
  function updateDial() {
    const n=selected().length
    tag.textContent=n+' selected'
    dial.disabled=!verified || !n || !agree.checked || remaining()>0
    dial.textContent=remaining()>0?'Cooldown · refresh in '+remaining()+' min':
      n===1?'Place 1 test call':'Place '+n+' test calls'
  }
  $('#checkCampaign').onclick=()=>task(async()=>{
    verified=false
    updateDial()
    $('#phoneInfo').textContent='Checking Sarvam campaign…'
    try {
      const {version}=await api('phone/check')
      if (mode.value!=='phone') return
      verified=true
      markSetupModel('voice-agents')
      $('#phoneInfo').textContent='Active campaign · agent matched'+(version?' · v'+version:'')+'. Verify dial window and HTTPS tools in Sarvam.'
      updateDial()
    } catch(err) {
      $('#phoneInfo').textContent=err.message
    }
  },$('#checkCampaign'))
  $('#preview').onchange=()=>{agree.checked=false; updateDial()}
  agree.onchange=updateDial
  $('#brief').oninput=e=>{
    if (mode.value==='phone' && e.target!==agree) {
      agree.checked=false
      updateDial()
    }
  }
  if (!config.configured) {
    $('#mode option[value=live]').disabled=true
    $('#mode').value='practice'
  }
  $('#mode').onchange=()=>{
    const phone=mode.value==='phone'
    verified=false
    agree.checked=false
    $('#phoneSetup').hidden=!phone
    setStatus(phone?'Voice Agents setup':mode.value==='live'?'Sarvam configured':'Rehearsal',!phone||!missing.length)
    $('#bookingHint').hidden=phone || f.goal.value==='availability'
    $('.welcome p').hidden=phone
    desk.classList.toggle('phone',phone)
    if (phone) $('#phoneSetup').before(desk)
    else $('.columns').append(desk)
    label.textContent=phone?'Test contacts':'Vendor desk'
    help.textContent=phone?'Select one consenting phone for the first test. Only numbers enrolled on this server are available.':intro
    tip.innerHTML=phone?'<h3>First call checklist</h3><p>Use an active test campaign with your rented number. Connect both HTTPS tools, then check your campaign and approve a tester.</p>':''
    if (phone) {
      $('#preview').innerHTML=contacts.map((c,i)=>`<label class="contact">
        <input type="checkbox" id="tester${i}"><strong><bdi data-user-text>${escape(c.label)}</bdi></strong><small>Contact ${i+1}</small></label>`).join('')
      $('#hint').textContent='Real outbound calls use Sarvam credits. No browser tabs needed.'
      $('#dictate').hidden=!config.configured
      $('#phoneInfo').textContent=missing.length?'Set in .env and restart: '+missing.join(', '):'Ready for a read-only campaign check.'
      $('#checkCampaign').disabled=!!missing.length
      updateDial()
      return
    }
    rooms()
    tag.textContent='3 in parallel'
    dial.disabled=false
    dial.textContent='Create 3 vendor rooms →'
    const live=$('#mode').value==='live'
    $('#dictate').hidden=!config.configured
    $('#hint').textContent=live ? 'Voice and text go to Sarvam (Dictate, Saaras, 105B, Prism, Mayura, Bulbul).' :
      'Practice with manual replies. No calls are placed.'
  }
  $('#mode').onchange()
  $('#brief').onsubmit=async e=>{
    e.preventDefault()
    if (recording||working||micBusy) return
    if (pendingNote) return notice('Interpret the transcript or edit the vendor request before starting.')
    if (!f.request.value.trim()) {
      $('#requestError').hidden=false
      f.request.setAttribute('aria-invalid','true')
      f.request.focus()
      return
    }
    const brief=Object.fromEntries(new FormData(e.target))
    brief.target=Number(brief.target||0)
    brief.ceiling=Number(brief.ceiling||0)
    await task(async()=>{
      const phone=mode.value==='phone'
      const chosen=phone?selected():[]
      if (phone && (!verified || !chosen.length || !agree.checked)) throw Error('Check the campaign, select a contact and confirm permission.')
      if (phone && !confirm(t('Place real calls to {0}?',chosen.map(c=>c.label).join(', '))+'\n'+
          [goalName(),brief.request,brief.locality,brief.date,brief.start,brief.end].filter(Boolean).join(' · ')+' · '+t('This uses paid credits.'))) return
      if (phone) {
        verified=false
        agree.checked=false
        $('#phoneInfo').textContent='Submitting once… If delivery is uncertain, check the campaign before retrying.'
      }
      const {owner}=await api('start',{
        brief,
        live:phone||mode.value==='live',
        phone,
        approved:phone,
        contacts:chosen.map(c=>c.id),
        advisorModel:$('#advisorModel').value,
        voiceId:$('#voiceOutput').value,
        subtitleLang:$('#subtitleLang').value,
        anchor:billAnchor,
        usedModels:[...setupUsedModels]
      })
      location.hash=owner
    },$('#start'))
    if (mode.value==='phone') updateDial()
  }
}

let billDefaults={}
function resetBill() {
  const form=$('#brief')
  for (const [key,value] of Object.entries(billDefaults)) {
    if (form.elements[key].value===value) form.elements[key].value=''
  }
  billDefaults={}
  billAnchor=null
  $('#billName').textContent='No file selected'
  $('#billPreview').hidden=true
  $('#billPreview').replaceChildren()
  $('#clearBill').hidden=true
  $('#billStatus').textContent='Choose a bill for this request.'
  $('#consent').checked=false
  form.dispatchEvent(new Event('input',{bubbles:true}))
}

async function parseBillFile(file) {
  $('#billName').textContent=file.name
  $('#billStatus').textContent='Parsing bill with Sarvam Document AI (Sarvam Vision)…'
  $('#billFile').disabled=true
    $('#chooseBill').disabled=true
  const originalRequest=$('#request').value
  try {
    const lang=$('#voiceLang')?.value==='en-IN'?'en-IN':'indic'
    const res=await api('document?name='+encodeURIComponent(file.name)+'&lang='+encodeURIComponent(lang), file)
    const ex=res.extracted || {}
    if (!Number.isFinite(Number(ex.total_amount_inr)) || Number(ex.total_amount_inr)<=0)
      throw Error('No usable invoice total. Try another file.')
    if ($('#request').value!==originalRequest || $('#brief').elements.goal.value==='availability')
      throw Error('Attach the bill to a price request after reviewing the enquiry.')
    billAnchor={
      vendor:ex.vendor_name||'',
      summary:ex.item_summary||'',
      total:Number(ex.total_amount_inr)||0,
      taxes:Number(ex.taxes_or_fees_inr)||0,
      date:ex.quote_date||'',
      items:Array.isArray(ex.line_items)?ex.line_items:[],
      clef:res.clefCheck||null
    }
    markSetupModel('document-ai')
    const f=$('#brief').elements
    // A summary can omit quantities even when the invoice rows are correct.
    const lines=billAnchor.items.filter(it=>it?.name).map(it=>
      it.quantity ? it.quantity+' × '+it.name : it.name)
    const description=lines.length ? lines.join(', ') : billAnchor.summary
    if (!f.request.value.trim() && description && description.length+10<=f.request.maxLength) {
      f.request.value='Quote for '+description
      billDefaults.request=f.request.value
    }
    if (billAnchor.total && f.goal.value==='bargain' && !Number(f.target.value)) {
      f.target.value=Math.round(billAnchor.total * 0.9)
      billDefaults.target=f.target.value
      $('#extras').open=true
    }
    $('#brief').dispatchEvent(new Event('input',{bubbles:true}))
    const clefText=billAnchor.clef?` · Clef check: ${billAnchor.clef.legibleProb}% legible`:''
    $('#billStatus').textContent='Extracted with Document AI (sarvam-vision-v1)'+clefText
    const itemsHtml=billAnchor.items?.length?'<ul>'+billAnchor.items.slice(0,5).map(it=>`<li><bdi data-user-text>${escape(it.name||'Item')}</bdi>${it.quantity?' ('+escape(it.quantity)+')':''}${it.price_inr?' — '+price(Number(it.price_inr)):''}</li>`).join('')+'</ul>':''
    $('#billPreview').innerHTML=`<strong><bdi data-user-text>${escape(billAnchor.vendor||'Uploaded bill')}</bdi></strong> · <span>Total:</span> <b>${price(billAnchor.total)}</b>${billAnchor.taxes?' (<span>fees/GST</span> '+price(billAnchor.taxes)+')':''}<div><bdi data-user-text>${escape(billAnchor.summary||'')}</bdi></div>${itemsHtml}`
    $('#billPreview').hidden=false
    $('#clearBill').hidden=false
  } catch (err) {
    resetBill()
    $('#billStatus').textContent=err.message
    throw err
  } finally {
    $('#billFile').value=''
    $('#billFile').disabled=false
    $('#chooseBill').disabled=false
  }
}

async function cloneUserVoice(btn) {
  if (recording) return recording()
  if (micBusy) return
  silence()
  const waveEl=$('#voiceWaves')
  const finish=await capture(()=>recording?.(), true, levels=>updateWaveBars(waveEl, levels))
  btn.textContent='● Stop voice sample'
  btn.classList.add('recording')
  $('#cloneStatus').textContent='Speak naturally for 10–15 seconds to clone your voice in Content Studio…'
  recording=async()=>{
    recording=null
    micBusy=true
    btn.disabled=true
    btn.textContent='Cloning…'
    try {
      const clip=await finish()
      const lang=$('#voiceLang')?.value==='unknown'?'en-IN':$('#voiceLang').value
      const created=await api('voices/create?name='+encodeURIComponent('Munim Buyer')+'&lang='+encodeURIComponent(lang), clip)
      markSetupModel('content-studio')
      const sel=$('#voiceOutput')
      const opt=document.createElement('option')
      opt.value=created.id
      opt.textContent=`Cloned · ${created.name}`
      sel.appendChild(opt)
      sel.value=created.id
      $('#cloneStatus').textContent=`Voice cloned in Content Studio! Munim will speak in your voice.`
    } catch (e) {
      $('#cloneStatus').textContent=e.message
      notice(e.message)
    } finally {
      micBusy=false
      updateWaveBars(waveEl, null)
      btn.classList.remove('recording')
      btn.textContent='Clone my voice (12s)'
      btn.disabled=false
    }
  }
}

async function task(fn,button) {
  if (working) return
  notice()
  working=true
  if (button) button.disabled=true
  try {await fn()} catch(err) {notice(err.message)} finally {
    working=false
    if (button) button.disabled=false
  }
}

function transcript(c) {
  return c.turns.map((t,i)=>`<div class="turn ${t.speaker!=='Munim'?'them':''}" data-index="${i}"><small>${escape(t.speaker)} · ${t.time?at(t.time)+" IST":"Turn "+(i+1)}
    </small>
    <div><bdi data-user-text>${escape(t.text)}</bdi></div>
    ${t.translation?`<div class="subtitle"><strong>Subtitle (${escape(t.translation.model||'mayura:v1')}${t.translation.sourceLanguage?' · '+escape(t.translation.sourceLanguage)+'→'+escape(t.translation.targetLanguage||''):''}):</strong> <bdi data-user-text>${escape(t.translation.text)}</bdi></div>`:''}
    ${t.roman?`<div class="roman">Romanized: <bdi data-user-text>${escape(t.roman)}</bdi></div>`:''}</div>`).join('')
}

function booking() {
  const b=state.booking
  if (!b) return ''
  const label={confirmed:'Booking confirmed',pending:'Waiting for vendor acceptance',declined:'Booking declined',expired:'Booking expired'}
  const vendor=state.calls.find(c=>c.id===b.id)
  return `<div class="receipt" role="status" data-status="${b.status}"><h2>${label[b.status]}</h2><p>${escape(vendor?.name||'Vendor')} · ${price(b.price)}</p>
    <p><strong>Date and time</strong> · <bdi>${escape(b.date)} ${escape(b.slot)} IST</bdi></p>
    ${state.vendor!==undefined && b.status==='pending' ? '<button class="primary" data-action="accept">Accept exact terms</button> <button data-action="reject">Decline / change terms</button>' : ''}
    </div>`
}

function evidence(c) {
  return `<details id="d${c.id}"><summary>Conversation · ${c.turns.length} turns</summary>${transcript(c)}</details>`
}

function receiptMeta(c) {
  const r=c.receipt
  const pills=[]
  if (c.prism) {
    const ms=c.prism.latencyMs?` · ${c.prism.latencyMs}ms`:''
    pills.push(c.floorStopped || c.prism.hardFloor
      ? `<span class="pill floor">Prism floor guard (${c.prism.budgeProb}% budge${ms})</span>`
      : `<span class="pill prism">Prism: ${c.prism.budgeProb}% budge · ${escape(c.prism.stance)}${ms}</span>`)
    if (c.prism.feeRisk && c.prism.feeRisk!=='none') {
      pills.push(`<span class="pill fee">Prism fee risk: ${escape(c.prism.feeRisk)}</span>`)
    }
  }
  if (r?.earliestSlot) pills.push(`<span class="pill slot">${escape(r.earliestSlot)}</span>`)
  else if (r?.confirmedWindow) pills.push(`<span class="pill slot">${escape(r.confirmedWindow)}</span>`)
  if (r?.hiddenChargesCaught?.length) {
    for (const f of r.hiddenChargesCaught) {
      pills.push(`<span class="pill fee">Fee: ${escape(f.type)}${f.amount?' '+price(f.amount):''}</span>`)
    }
  }
  if (r?.analysis && r.analysis!=='Negotiation policy') {
    pills.push(`<span class="pill audit">${escape(r.analysis)}</span>`)
  }
  if (r?.priceDropTurn!=null && c.turns[r.priceDropTurn]) {
    pills.push(`<button class="link pillBtn" data-action="jump" data-id="${c.id}" data-index="${r.priceDropTurn}">↓ Price drop</button>`)
  }
  return pills.length ? `<div class="meta">${pills.join('')}</div>` : ''
}

function customer() {
  const {calls,booking:b}=state
  const eligible=calls.filter(c=>!c.reason).sort((a,b)=>a.total-b.total || (a.slot||'99:99').localeCompare(b.slot||'99:99') || a.id-b.id)
  const best=eligible[0]
  const active=!state.phone && calls.some(c=>isTalking(c)||c.stage==='invited')
  const baseline=Math.min(...eligible.map(c=>c.opening))
  const change=best && best.opening-best.total
  const canBook=state.bookable && (!b || b.status==='declined' || b.status==='expired')
  const subLang=state.subtitleLang||'en-IN'
  const advModel=state.advisorModel||'gemma4'
  return `<div class="pagehead row"><div><span class="eyebrow">Vendor desk</span><h1>${state.goal==='availability'?'Availability':state.goal==='quote'?'Vendor quotes':'Live negotiations'}</h1></div>
    <div class="deskActions">${active?'<button data-action="stop">Stop all</button>':''} <button data-action="cowork">Copy Cowork brief</button> <button data-action="delete">End & clear</button></div></div>
    ${state.live?'<details id="models"><summary>Sarvam AI</summary>'+renderStackBar(state.usedModels)+'</details>':''}
    <div class="terms"><bdi data-user-text>${escape(state.scope)}</bdi> <strong>${[state.brief.target?'Target '+price(state.brief.target):'',state.brief.ceiling?'Private limit '+price(state.brief.ceiling):''].filter(Boolean).join(' · ')}</strong></div>
    ${state.anchor?`<div class="anchorBanner"><strong>Document AI bill anchor (Sarvam Vision):</strong> ${escape(state.anchor.vendor||'Past bill')} · ${price(state.anchor.total)} ${state.anchor.summary?'· '+escape(state.anchor.summary):''}${state.anchor.items?.length?' · '+state.anchor.items.length+' line item(s) extracted':''}</div>`:''}
    ${booking()}
    ${state.phone?`<div class="panel phoneResults" role="status"><strong>${escape(state.notice||'Waiting for campaign status')}</strong><p>Manage queued calls in Sarvam Voice Agents. Clearing this screen ends local monitoring only.</p></div>`:''}
    ${state.live?`<div class="toolbar">
      <strong>Subtitles (Mayura):</strong>
      <select id="liveSubLang" aria-label="Subtitle language">
        ${[['en-IN','English'],['hi-IN','Hindi'],['ta-IN','Tamil'],['te-IN','Telugu'],['kn-IN','Kannada'],['ml-IN','Malayalam'],['mr-IN','Marathi'],['bn-IN','Bengali'],['gu-IN','Gujarati'],['pa-IN','Punjabi'],['od-IN','Odia']].map(([v,l])=>`<option value="${v}" ${subLang===v?'selected':''}>${l}</option>`).join('')}
      </select>
      <button data-action="translate">Translate all turns</button>
      <button data-action="romanize">Transliterate (Roman)</button>
    </div>`:''}
    <button class="jumpResults" data-action="results"><span>${state.goal==='availability'?'Vendor replies':'Quote comparison'}</span> ↓</button>
    <div class="cards ${calls.length===1?'single':''}">${calls.map(c=>`<article class="panel">
      <div class="row">${avatar(c.id)}<h3>${escape(c.name)}</h3></div>
      <span class="tag ${isTalking(c)?'pulse':''}">${c.busy?'Thinking…':escape(c.availability?c.reason:c.progress||stages[c.stage])}</span>
      ${state.goal==='availability'||(!c.opening&&!c.total) ? '' : `<div class="figures"><div><small>Opening</small><b>${price(c.opening)}</b></div><div><small>${c.proof?'Final':'Latest'}</small><b>${price(c.total)}</b></div></div>`}
      ${receiptMeta(c)}
      ${c.stage==='closed' ? `<p>${escape(c.reason)}</p>`:state.phone?'':`<div class="actions"><a class="button" href="#${c.token}" target="_blank" rel="noopener">Open room ↗</a><button data-id="${c.id}" data-action="copy">Copy link</button></div>`}
      ${c.turns.length?evidence(c):''}
    </article>`).join('')}</div>
    ${state.goal==='availability'?'<section class="panel quotes"><h2>Vendor replies</h2>'+calls.map(c=>'<p><strong>'+escape(c.name)+'</strong> · '+escape(c.reason||stages[c.stage])+'</p>'+(c.availability && c.turns[c.proof]?'<blockquote data-user-text dir="auto">'+escape(c.turns[c.proof].text)+'</blockquote>':'')).join('')+'</section>':`    <section class="panel quotes"><div class="row"><h2>Quote comparison</h2><span class="tag">${eligible.length} eligible</span></div>
    ${best?`<div class="saving"><strong>${price(best.total)} · ${escape(best.name)}</strong>
       <span>${change>=0?priceChange(change)+' negotiated off opening':priceChange(-change)+' above opening'}</span>
       ${eligible.length>1?`<span>${baseline>=best.total?priceChange(baseline-best.total)+' below':priceChange(best.total-baseline)+' above'} best opening</span>`:''}</div>`:
       '<p>No comparable quotes yet. Vendors must confirm the full price and requested terms.</p>'}
    ${[...eligible,...calls.filter(c=>c.reason)].map((c,i)=>`<div class="quote">
      <strong>${c.reason?'':(i+1)+'. '}${escape(c.name)}</strong><b>${c.proof?price(c.total):'—'}</b>
      <small>${escape(c.reason||'Valid until '+at(c.expires)+' IST')}${c.receipt?.earliestSlot?' · '+escape(c.receipt.earliestSlot):''}</small>
      ${c.proof!=null && c.turns[c.proof]?`<button data-action="proof" data-id="${c.id}">Text proof</button>`:''}
      ${canBook && !c.reason?`<button class="primary" data-action="book" data-id="${c.id}" data-revision="${c.proof}">Confirm booking</button>`:''}</div>`).join('')}
    ${state.live?`<div class="toolbar">
      <strong>Deal Advisor (Token Factory):</strong>
      <select id="liveAdvisorModel" aria-label="Token Factory model">
        ${[['gemma4','Gemma 4 31B'],['deepseekv4.1-flash-1017','DeepSeek V4.1 Flash'],['qwen38-27b','Qwen 3.8 27B'],['glm5.3-flash','GLM-5.3 Flash'],['sarvam-105b','Sarvam 105B']].map(([v,l])=>`<option value="${v}" ${advModel===v?'selected':''}>${l}</option>`).join('')}
      </select>
      <button class="primary" data-action="advise">Get AI Deal Advice</button>
    </div>`:''}
    ${state.advice?`<div class="advisorCard">
      <h3>${escape(state.advice.winner||'Recommendation')} <span class="pill audit">${escape(state.advice.model)}</span></h3>
      <p><strong>Verdict:</strong> <bdi data-user-text>${escape(state.advice.verdict)}</bdi></p>
      <p><strong>Risk watch:</strong> <bdi data-user-text>${escape(state.advice.risk_note)}</bdi></p>
      <p><strong>Next move:</strong> <bdi data-user-text>${escape(state.advice.next_move)}</bdi></p>
    </div>`:''}
    <p>${state.bookable?'A booking needs separate approval from the vendor.':'For comparison only. No order or booking has been placed.'}</p></section>`}`
}

const priceChange=n=>'₹'+n.toLocaleString('en-IN')
function vendor(c) {
  const live=state.live
  return `<div class="narrow"><div class="pagehead"><span class="eyebrow">Vendor room 0${c.id+1}</span><h1>${escape(c.name)}</h1></div>
    <div class="terms"><bdi data-user-text>${escape(state.scope)}</bdi></div>${booking()}
    <section class="panel">
    ${c.stage==='invited'?`<h2>Join a test negotiation</h2>
      <p>Munim is an AI negotiating for a customer. ${live?'Sarvam processes your replies. The customer can read the transcript.':'This rehearsal uses structured text replies. The customer can read your transcript.'} Session data stays on this server for up to two hours. Use fictional details.</p>
      <button class="primary" data-action="join">I agree & join</button> <button data-action="leave">Decline</button>`:
      `<div class="row"><h2>${stages[c.stage]}</h2>${isTalking(c)?'<button class="link" data-action="leave">Leave</button>':''}</div>
      ${c.stage==='closed'?`<p>${escape(c.reason)}</p>`:''}
      ${c.stage==='quoted'?`<p>Offered ${price(c.total)} · Valid until ${at(c.expires)} IST. ${state.bookable?'Keep this room open for booking.':''}</p>`:''}
      ${c.stage==='quoted' && state.goal==='bargain' && !c.reason ?
        `<p>${c.sharePrice?'Munim may share this rate anonymously with other vendors.':'Your rate is private. Sharing is optional.'}</p>
        <button type="button" data-action="share-price">${c.sharePrice?'Stop sharing my rate':'Allow anonymous price sharing'}</button>`:''}
      <div class="chat">${transcript(c)}</div>
      ${isTalking(c)?`<form id="reply">
        ${live?`<div class="vendorVoice">
          <div id="roomWaves" class="voiceWaves compact" aria-hidden="true">${'<i></i>'.repeat(15)}</div>
          <div class="actions"><button type="button" data-action="speak">▶ Hear Munim${state.voiceId?' (Cloned)':''}</button>
          <button type="button" class="primary" id="mic" data-action="mic">Speak reply</button></div>
        </div>
        <input name="reply" maxlength="600" placeholder="Or type a reply in your language" required>`:
        c.awaitingTime?`<label>Available time · IST<input required type="time" name="slot"></label>`:
        state.goal==='availability'?`<label>Availability<select name="availability"><option value="available">Available</option><option value="unavailable">Unavailable</option></select></label>
          <label>Details<input required name="details" maxlength="500" placeholder="Stock, minimum order, lead time"></label>`:
        `<label>All-inclusive price (₹)<input type="number" name="total" min="1" max="100000000" required placeholder="Whole rupees"></label>
        <label><input type="checkbox" name="firm"> This is my firm price</label>`}
        <div class="actions"><button class="primary">${live?'Send reply':c.awaitingTime?'Send time':state.goal==='availability'?'Send answer':'Offer total'}</button>
        ${c.stage==='readback'?`<button type="button" data-action="yes">Yes · ₹${c.total}</button>`:''}
        ${live||state.goal==='availability'?'':'<button type="button" data-action="unclear">Extra costs</button>'}</div>
      </form>`:''}`}
    </section></div>`
}

async function refresh(snapshot) {
  const next=snapshot||await api('state')
  if (recording || micBusy) return
  const value=JSON.stringify(next)
  if (signature===value) return
  signature=value
  state=next
  setStatus(state.phone?'Sarvam phone':state.live?'Sarvam live':'Rehearsal · No AI')
  const open=[...document.querySelectorAll('details[open]')].map(d=>d.id)
  const vendorCall=state.vendor!==undefined && state.calls[0]
  $('#room').innerHTML=vendorCall?vendor(vendorCall):customer()
  open.forEach(id=>{if ($('#'+id)) $('#'+id).open=true})
  const chat=$('.narrow .chat')
  if (chat) chat.scrollTop=chat.scrollHeight
  const turnIdx=vendorCall?last(vendorCall):-1
  if (vendorCall && state.live && isTalking(vendorCall) && autoSpeak && !vendorCall.busy && turnIdx!==lastSpokenTurn) {
    lastSpokenTurn=turnIdx
    play('speak',{index:turnIdx}).catch(e=>notice(e.message))
  }
}

function silence() {
  player?.pause()
  player=null
}

function clearAudioCache() {
  for (const url of audioCache.values()) URL.revokeObjectURL(url)
  audioCache.clear()
}

async function play(path,data,cacheSuffix='') {
  silence()
  const key=JSON.stringify({path,data,cacheSuffix})
  if (!audioCache.has(key)) audioCache.set(key,URL.createObjectURL(await api(path,data,true)))
  if (recording) return
  player=new Audio(audioCache.get(key))
  try { await player.play() } catch { throw Error('Click playback to hear the clip.') }
}

let pendingNote=false, pendingAudio, lastDetectedLang=''
function voiceStatus(message) {
  $('#voiceStatus').hidden=!message
  $('#voiceStatus').textContent=message
}

function invalidateNote(message) {
  pendingNote=true
  voiceStatus(message)
  $('#consent').checked=false
  $('#brief').dispatchEvent(new Event('input',{bubbles:true}))
}

async function interpretNote() {
  const form=$('#brief'), f=form.elements
  const text=$('#summary').value.trim()
  if (!text) throw Error('Enter what you heard or record another request.')
  invalidateNote('Understanding your request with Sarvam 105B…')
  $('#retryBrief').disabled=true
  $('#summary').readOnly=true
  try {
    const {fields}=await api('brief',{text})
    markSetupModel('sarvam-105b')
    if (!fields.request?.trim()) throw Error('Please include the product or service you need.')
    if (billAnchor) resetBill()
    for (const key of ['request','goal','locality','date','start','end','target','ceiling']) {
      f[key].value=fields[key]||''
    }
    if (!f.goal.value) throw Error('Choose a goal for your request.')
    $('[name=goal]:checked').dispatchEvent(new Event('change'))
    $('#extras').open=!!(fields.date||fields.locality||fields.target||fields.ceiling||fields.start||fields.end)
    pendingNote=false
    form.dispatchEvent(new Event('input',{bubbles:true}))
    const langTag=lastDetectedLang && lastDetectedLang!=='unknown' ? ` (${lastDetectedLang})` : ''
    voiceStatus(fields.clarification || `Ready to start${langTag} · ${goalName()}`)
  } catch (err) {
    voiceStatus('Your transcript is saved here. Edit it or tap Interpret again.')
    throw err
  } finally {
    $('#retryBrief').disabled=false
    $('#summary').readOnly=false
  }
}

async function recognizeNote() {
  const mic=$('#dictate')
  mic.disabled=true
  $('#retryAudio').hidden=true
  $('#retryBrief').disabled=true
  $('#spoken').hidden=true
  invalidateNote('Listening back with Sarvam Dictate & Saaras…')
  try {
    const lang=$('#voiceLang')?.value || 'unknown'
    const {text, language, engine}=await api('transcribe?lang='+encodeURIComponent(lang),pendingAudio)
    lastDetectedLang=language||''
    markSetupModel(engine||'dictate')
    $('#summary').value=text
    if ($('#engineBadge')) {
      $('#engineBadge').textContent=engine?.startsWith('dictate')?'Sarvam Dictate':'Sarvam Saaras v4'
      $('#engineBadge').hidden=false
    }
    $('#spoken').hidden=false
    pendingAudio=null
  } catch (err) {
    $('#retryAudio').hidden=false
    voiceStatus('No transcript yet. Retry the same clip or record again.')
    throw err
  } finally {
    $('#retryBrief').disabled=false
    if (pendingAudio) mic.disabled=false
  }
  try { await interpretNote() } finally { mic.disabled=false }
}

async function microphone(button) {
  if (recording) return recording()
  if (micBusy) return
  silence()
  const original=originalText(button)
  const turn=state?.calls[0].turns.length
  const waveEl=token ? $('#roomWaves') : $('#voiceWaves')
  const finish=await capture(()=>recording?.(), !token, levels=>updateWaveBars(waveEl, levels))
  if (!token) {
    $('#retryAudio').hidden=true
    $('#spoken').hidden=true
    pendingAudio=null
    invalidateNote('Recording… Speak clearly, then pause 3 seconds or tap Stop.')
  }
  button.setAttribute('aria-pressed','true')
  button.textContent=token?'● Stop & send':'● Stop recording'
  button.classList.add('recording')
  recording=async()=>{
    recording=null
    micBusy=true
    button.disabled=true
    button.textContent='Processing…'
    try {
      const clip=await finish()
      if (token) {
        const next=await api('reply?index='+turn,clip)
        micBusy=false
        await refresh(next)
      } else {
        pendingAudio=clip
        await recognizeNote()
      }
    } catch(e) {
      if (!token && !pendingAudio && $('#spoken').hidden)
        voiceStatus('Could not read the clip. Check your microphone and try again.')
      notice(e.message)
    } finally {
      micBusy=false
      updateWaveBars(waveEl, null)
      button.classList.remove('recording')
      button.setAttribute('aria-pressed','false')
      button.textContent=original
      button.disabled=false
    }
  }
}

$('#dictate').onclick=e=>task(()=>microphone(e.currentTarget||$('#dictate')))
$('#room').onsubmit=e=>{
  e.preventDefault()
  const f=e.target.elements
  const data=state.live ? {text:f.reply.value} : f.slot ? {intent:'yes',slot:f.slot.value,total:0,text:f.slot.value+' IST'} : state.goal==='availability' ?
    {intent:f.availability.value,text:f.availability.value+' · '+f.details.value} :
    {text:'₹'+f.total.value+' all inclusive'+(f.firm.checked?' fixed':''),intent:f.firm.checked?'firm':'offer',total:Number(f.total.value)}
  task(()=>reply(data),e.submitter)
}
async function reply(data) {
  silence()
  await refresh(await api('reply',{index:state.calls[0].turns.length,...data}))
}

function jumpToTurn(id, index) {
  const details=$('#d'+id)
  if (!details) return
  details.open=true
  const el=details.querySelector(`.turn[data-index="${index}"]`) || details.querySelector('.turn:last-child')
  if (el) {
    el.scrollIntoView({block:'center'})
    el.classList.add('highlight')
    setTimeout(()=>el.classList.remove('highlight'),1600)
  }
}

function coworkPayload() {
  if (state.goal==='availability') {
    return [
      'Sarvam Cowork Availability Brief (Munim)',
      `Request: ${state.scope}`,
      ...state.calls.map(c=>{
        const details=c.turns[c.proof]?.text || ''
        const answer=c.availability ? `${c.reason} · ${details.replace(/^(unavailable|available) · /i,'')}` :
          c.stage==='closed' ? c.reason : 'Awaiting reply'
        return `- ${c.name}: ${answer}`
      }),
      'Task for Cowork: Log availability and follow up on outstanding enquiries.'
    ].join('\n')
  }
  const lines = [
    `Sarvam Cowork Follow-Up Brief (Munim)`,
    `Request: ${state.scope}`,
    state.anchor ? `Past Bill Anchor (Document AI): ${state.anchor.vendor||'Bill'} · ${price(state.anchor.total)}` : '',
    `Vendor Quotes:`,
    ...state.calls.map(c => `- ${c.name}: ${c.proof?price(c.total):'No final quote'} (Opening: ${price(c.opening)}, Stage: ${c.stage}${c.prism?`, Prism budge: ${c.prism.budgeProb}%, Fee risk: ${c.prism.feeRisk}`:''})`),
    state.advice ? `AI Deal Advice (${state.advice.model}): ${state.advice.winner} — ${state.advice.verdict}` : '',
    state.booking?.status==='confirmed'
      ? `Task for Cowork: Draft a confirmation email to ${state.calls.find(c=>c.id===state.booking.id).name} and log this quote comparison in my supplier tracker.`
      : 'Task for Cowork: Log this quote comparison in my supplier tracker.'
  ].filter(Boolean)
  return lines.join('\n')
}

$('#room').onclick=event=>{
  const button=event.target.closest('button')
  if (!button) return
  const action=button.dataset.action
  if (!action || (recording || micBusy) && action!=='mic') return
  const id=Number(button.dataset.id??state.vendor)
  const c=state.calls.find(c=>c.id===id)
  task(async()=>{
    switch(action) {
      case 'results': {
        const results=$('.quotes')
        results.tabIndex=-1
        results.focus({preventScroll:true})
        results.scrollIntoView({block:'start'})
        return
      }
      case 'copy':
        await navigator.clipboard.writeText(urlFor(c.token))
        button.textContent='Copied'
        return
      case 'cowork':
        await navigator.clipboard.writeText(coworkPayload())
        button.textContent='Copied for Cowork ✓'
        return
      case 'translate':
        return refresh(await api('translate',{target:$('#liveSubLang')?.value||'en-IN',roman:false}))
      case 'romanize':
        return refresh(await api('translate',{target:$('#liveSubLang')?.value||'en-IN',roman:true}))
      case 'advise':
        return refresh(await api('advise',{model:$('#liveAdvisorModel')?.value||'gemma4'}))
      case 'delete':
        if (!confirm(t(state.phone?'Clear the local dashboard? This cannot cancel calls queued in Sarvam.':'Clear these rooms permanently?'))) return
        clearAudioCache()
        await api('delete')
        location.replace('/')
        return

      case 'jump':
        jumpToTurn(id, Number(button.dataset.index))
        return
      case 'proof':
        jumpToTurn(id, c.proof)
        return
      case 'speak': return play('speak',{index:last(c)})
      case 'mic': return microphone(button)
      case 'share-price': return refresh(await api('share-price',{revision:c.proof,allowed:!c.sharePrice}))
      case 'yes': return reply({text:'हाँ',intent:'yes',total:0})
      case 'unclear': return reply({text:'Extra costs',intent:'unclear',total:0})
      case 'join':
        autoSpeak=true
        return refresh(await api('join',{consent:true}))
      case 'leave': silence(); return refresh(await api('leave'))
      case 'stop': return refresh(await api('stop'))
      case 'book': return refresh(await api('book',{id,revision:Number(button.dataset.revision)}))
      case 'accept': case 'reject': return refresh(await api('decision',{accept:action==='accept'}))
    }
  },button)
}

window.onhashchange=()=>{
  if (roomToken()!==token) location.reload()
}
async function init() {
  if (!token) {
    const response=await fetch('/config')
    if (!response.ok) {
      setStatus('Offline',false)
      throw Error((await response.json()).error)
    }
    await setup(await response.json())
    if (/^#(sarvamJourney|svc-\d\d)$/.test(location.hash)) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView({behavior:'instant'})
    }
    return
  }
  await refresh()
  async function poll() {
    if (navigator.onLine && !working && !recording && !micBusy) {
      try {await refresh()} catch(e) {if (navigator.onLine) notice(e.message)}
    }
    setTimeout(poll,1000)
  }
  setTimeout(poll,1000)
}
initLanguage().then(init).catch(e=>notice(e.message))

// Progressive Web App: Service Worker registration, install prompt, and offline status
if ('serviceWorker' in navigator) {
  const registerSW = () => navigator.serviceWorker.register('/sw.js').catch(() => {})
  if (document.readyState === 'complete') registerSW()
  else window.addEventListener('load', registerSW, { once: true })
}
let deferredInstallPrompt = null
const installBtn = document.getElementById('installApp')
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  deferredInstallPrompt = event
  if (installBtn) installBtn.hidden = false
})
if (installBtn) {
  installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return
    deferredInstallPrompt.prompt()
    await deferredInstallPrompt.userChoice.catch(() => {})
    deferredInstallPrompt = null
    installBtn.hidden = true
  })
}
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null
  if (installBtn) installBtn.hidden = true
})
window.addEventListener('offline', () => {
  renderStatus()
  notice('You are offline. Reconnect to use live voice and vendor negotiation.')
})
window.addEventListener('online', () => {
  renderStatus()
  const err = document.getElementById('error')
  if (err && err.textContent===t('You are offline. Reconnect to use live voice and vendor negotiation.')) err.hidden = true
  if (!token && $('#setup').hidden) init().catch(e=>notice(e.message))
  if (token) (state ? refresh() : init()).catch(e=>notice(e.message))
})

function initChapters() {
  const journey = document.getElementById('sarvamJourney')
  const chapters = Array.from(document.querySelectorAll('.cinemaChapter'))
  if (token || !journey || !chapters.length) return

  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!reduceMotion) document.documentElement.classList.add('has-cinema-js')

  const counterEl = document.getElementById('cinemaCounter')
  const nameEl = document.getElementById('cinemaActiveName')
  const fillEl = document.getElementById('cinemaProgressFill')
  const dots = Array.from(document.querySelectorAll('.cinemaDot'))

  const setActive = idx => {
    const ch = chapters[idx]
    if (!ch) return
    if (counterEl) counterEl.textContent = `${ch.dataset.index || String(idx + 1).padStart(2, '0')} / ${chapters.length}`
    if (nameEl) nameEl.textContent = ch.dataset.title || ''
    dots.forEach((d, i) => d.classList.toggle('is-active', i === idx))
  }

  if ('IntersectionObserver' in window) {
    const revealIO = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) entry.target.classList.add('is-visible')
      }
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.14 })
    chapters.forEach(ch => revealIO.observe(ch))

    const activeIO = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const idx = chapters.indexOf(entry.target)
          if (idx >= 0) setActive(idx)
        }
      }
    }, { rootMargin: '-40% 0px -40% 0px', threshold: 0 })
    chapters.forEach(ch => activeIO.observe(ch))
  } else {
    chapters.forEach(ch => ch.classList.add('is-visible'))
  }

  let ticking = false
  const updateScroll = () => {
    ticking = false
    const vh = window.innerHeight || 800
    const rect = journey.getBoundingClientRect()
    const total = Math.max(1, journey.offsetHeight - vh)
    const pct = Math.min(100, Math.max(0, (-rect.top / total) * 100))
    if (fillEl) fillEl.style.width = `${Math.max(8, pct).toFixed(1)}%`

    if (!reduceMotion) {
      for (const ch of chapters) {
        const r = ch.getBoundingClientRect()
        if (r.bottom < -120 || r.top > vh + 120) continue
        const p = Math.max(-1, Math.min(1, ((r.top + r.height / 2) - vh / 2) / vh))
        ch.style.setProperty('--p', p.toFixed(3))
      }
    }
  }
  const onScroll = () => {
    if (!ticking) {
      ticking = true
      requestAnimationFrame(updateScroll)
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
  updateScroll()
}
initChapters()
