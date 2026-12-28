import {initLanguage, originalText, t} from './i18n.js'
import {capture} from './mic.js'
import {mobileList,pickMobiles} from './phone.js'
import {typedRequest,requestBrief,needsBudgetReview} from './request.js'
import {initHistory,initCampaignPicker,languageOptions,advisorOptions,adviceCard,translateLabel} from './history.js'

const $ = s=>document.querySelector(s)
const escape = value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const price = n=>n ? '₹'+n.toLocaleString('en-IN') : '—'
const at = t=>new Date(t).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const urlFor = token=>location.origin+'/#'+token
const last = c=>c.turns.length-1
const stages = {answered:'Answered',dialing:'Submitted · awaiting attempt',invited:'Waiting to join',opening:'Getting price',probe:'Checking fees',counter:'Negotiating',readback:'Checking terms',quoted:'Quote received',closed:'Ended'}
const isTalking = c=>['opening','probe','counter','readback'].includes(c.stage)
// Service anchors share the fragment with server-generated room UUIDs.
function roomToken() {
  const hash=location.hash.slice(1)
  return /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(hash) ? hash.toLowerCase() : ''
}
const campaignsPage=/^\/campaigns\/[a-f0-9-]{36}\/?$/i.test(location.pathname)
const token = campaignsPage ? '' : roomToken()
$('#historyButton').hidden=!!token
const VOICE_PREF_KEY = 'munim.selectedVoice'
const DEFAULT_VOICE = 'builtin:shubh'
const CREATE_VOICE_VALUE = '__create__'
const DEFAULT_BUILTIN_VOICES = [
  { id: 'shubh', label: 'Male · Shubh (Default)', gender: 'male' },
  { id: 'priya', label: 'Female · Priya', gender: 'female' }
]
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
let demo=false, appConfigured=false, builtinVoices=DEFAULT_BUILTIN_VOICES, savedVoices=[], voicesLoaded=false
let selectedVoice=loadSelectedVoice(), cloneClip=null, cloneClipUrl=''
const audioCache=new Map()

function isSettingsPage() {
  return !token && location.hash === '#settings'
}

function validVoiceValue(val) {
  return val === 'builtin:shubh' || val === 'builtin:priya' || (typeof val === 'string' && /^cloned:[A-Za-z0-9_-]{1,120}$/.test(val))
}

function loadSelectedVoice() {
  try {
    const saved = localStorage.getItem(VOICE_PREF_KEY)
    if (validVoiceValue(saved)) return saved
  } catch {}
  return DEFAULT_VOICE
}

function saveSelectedVoice(val) {
  selectedVoice = validVoiceValue(val) ? val : DEFAULT_VOICE
  try { if (!demo) localStorage.setItem(VOICE_PREF_KEY, selectedVoice) } catch {}
  renderVoiceDropdown()
  renderSettingsVoices()
}

function voicePayload() {
  if (selectedVoice.startsWith('cloned:')) {
    return { voiceId: selectedVoice.slice(7), voiceSpeaker: 'shubh' }
  }
  return { voiceId: '', voiceSpeaker: selectedVoice === 'builtin:priya' ? 'priya' : 'shubh' }
}

function renderVoiceDropdown() {
  const sel = $('#voiceOutput')
  if (!sel) return
  const opts = [
    ...builtinVoices.map(v => ({ value: 'builtin:' + v.id, label: v.label })),
    ...savedVoices.map(v => ({ value: 'cloned:' + v.id, label: `Cloned · ${v.name}${v.language ? ' (' + v.language + ')' : ''}`,disabled:!appConfigured })),
    ...(appConfigured ? [{ value: CREATE_VOICE_VALUE, label: '+ Create a new Voice' }] : [])
  ]
  sel.innerHTML = opts.map(o => `<option value="${escape(o.value)}"${o.disabled?' disabled':''}>${escape(o.label)}</option>`).join('')
  if (!opts.some(o => !o.disabled && o.value === selectedVoice && o.value !== CREATE_VOICE_VALUE)) {
    selectedVoice = DEFAULT_VOICE
    try { if (!demo) localStorage.setItem(VOICE_PREF_KEY, selectedVoice) } catch {}
  }
  sel.value = selectedVoice
}

function renderSettingsVoices() {
  const builtinEl = $('#builtinVoicesList')
  const clonedEl = $('#clonedVoicesList')
  if (!builtinEl || !clonedEl) return
  builtinEl.innerHTML = builtinVoices.map(v => {
    const val = 'builtin:' + v.id
    const active = selectedVoice === val
    return `<div class="voiceRow ${active ? 'selected' : ''}">
      <div class="voiceRowMeta"><strong>${escape(v.label)}</strong><small>Bulbul v3 · ${v.gender === 'female' ? 'Female' : 'Male'}</small></div>
      <div class="voiceRowActions">
        <button type="button" data-voice-action="preview" data-voice-val="${escape(val)}" ${appConfigured ? '' : 'disabled'}>Preview</button>
        <button type="button" class="${active ? 'primary' : ''}" data-voice-action="select" data-voice-val="${escape(val)}">${active ? 'Selected' : 'Select'}</button>
      </div>
    </div>`
  }).join('')
  if (!savedVoices.length) {
    clonedEl.innerHTML = `<small>${appConfigured ? (voicesLoaded ? 'No cloned voices yet. Record or upload a 10–15 second sample on the left.' : 'Load your saved Sarvam Content Studio voices with Refresh.') : demo ? (voicesLoaded ? 'No saved voices.' : 'Refresh to load saved voices.') : 'Connect SARVAM_API_KEY to load your cloned voices.'}</small>`
    return
  }
  clonedEl.innerHTML = savedVoices.map(v => {
    const val = 'cloned:' + v.id
    const active = selectedVoice === val
    return `<div class="voiceRow ${active ? 'selected' : ''}">
      <div class="voiceRowMeta"><strong><bdi data-user-text>${escape(v.name)}</bdi></strong><small>Content Studio${v.language ? ' · ' + escape(v.language) : ''}</small></div>
      <div class="voiceRowActions">
        <button type="button" data-voice-action="preview" data-voice-val="${escape(val)}" ${appConfigured ? '' : 'disabled'}>Preview</button>
        <button type="button" class="${active ? 'primary' : ''}" data-voice-action="select" data-voice-val="${escape(val)}" ${appConfigured ? '' : 'disabled'}>${active ? 'Selected' : 'Select'}</button>
        ${!demo && appConfigured ? `<button type="button" class="dangerBtn" data-voice-action="delete" data-voice-id="${escape(v.id)}" data-voice-name="${escape(v.name)}">Delete</button>` : ''}
      </div>
    </div>`
  }).join('')
}

function setCloneStatus(message, isError=false) {
  const el = $('#cloneStatus')
  if (!el) return
  el.textContent = message
  el.classList.toggle('err', isError)
}

function clearCloneSample() {
  if (cloneClipUrl) {
    URL.revokeObjectURL(cloneClipUrl)
    cloneClipUrl = ''
  }
  cloneClip = null
  const fileEl = $('#cloneFile')
  if (fileEl) fileEl.value = ''
  const audioEl = $('#cloneSampleAudio')
  if (audioEl) {
    audioEl.pause()
    audioEl.removeAttribute('src')
    audioEl.hidden = true
  }
  const clearBtn = $('#cloneClearBtn')
  if (clearBtn) clearBtn.hidden = true
  const submitBtn = $('#cloneSubmitBtn')
  if (submitBtn) submitBtn.disabled = true
  const infoEl = $('#cloneClipInfo')
  if (infoEl) infoEl.textContent = 'No audio sample selected yet. Accepts WAV, MP3, M4A, OGG, or WebM (up to 5 MB).'
}

function setCloneSample(blob, label) {
  if (cloneClipUrl) URL.revokeObjectURL(cloneClipUrl)
  cloneClip = blob
  cloneClipUrl = URL.createObjectURL(blob)
  const audioEl = $('#cloneSampleAudio')
  if (audioEl) {
    audioEl.src = cloneClipUrl
    audioEl.hidden = false
  }
  if ($('#cloneClearBtn')) $('#cloneClearBtn').hidden = false
  if ($('#cloneSubmitBtn')) $('#cloneSubmitBtn').disabled = !appConfigured
  if ($('#cloneClipInfo')) $('#cloneClipInfo').textContent = label
  if ($('#cloneDoneBar')) $('#cloneDoneBar').hidden = true
  setCloneStatus('')
}

function normalizeAudioMime(file) {
  const raw = (file.type || '').split(';')[0].trim().toLowerCase()
  const map = {
    'audio/wav': 'audio/wav',
    'audio/wave': 'audio/wav',
    'audio/x-wav': 'audio/wav',
    'audio/mpeg': 'audio/mpeg',
    'audio/mp3': 'audio/mpeg',
    'audio/mp4': 'audio/mp4',
    'audio/x-m4a': 'audio/mp4',
    'audio/m4a': 'audio/mp4',
    'audio/ogg': 'audio/ogg',
    'audio/webm': 'audio/webm'
  }
  if (map[raw]) return map[raw]
  const ext = (file.name || '').split('.').pop()?.toLowerCase()
  return { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', ogg: 'audio/ogg', webm: 'audio/webm' }[ext] || ''
}

async function loadSavedVoices({ silent = false } = {}) {
  if (!appConfigured && !demo) return
  const statusEl = $('#voicesListStatus')
  if (statusEl && !silent) statusEl.textContent = 'Loading Content Studio voices…'
  try {
    const { voices = [] } = await api('voices/list')
    savedVoices = Array.isArray(voices) ? voices : []
    voicesLoaded = true
    if (selectedVoice.startsWith('cloned:') && !savedVoices.some(v => 'cloned:' + v.id === selectedVoice)) {
      selectedVoice = DEFAULT_VOICE
      try { if (!demo) localStorage.setItem(VOICE_PREF_KEY, selectedVoice) } catch {}
    }
    renderVoiceDropdown()
    renderSettingsVoices()
    if (statusEl) statusEl.textContent = savedVoices.length ? `Loaded ${savedVoices.length} Content Studio voice(s).` : ''
  } catch (err) {
    if (statusEl && !silent) statusEl.textContent = err.message
    if (!silent) throw err
  }
}

function applyRoute() {
  if (token) return
  const settingsOpen = isSettingsPage()
  if (recording) recording()
  silence()
  $('#setup').hidden = settingsOpen
  $('#settings').hidden = !settingsOpen
  $('#settingsLink')?.toggleAttribute('aria-current', settingsOpen)
  if (settingsOpen) {
    $('#settingsLink')?.setAttribute('aria-current', 'page')
    notice()
    renderSettingsVoices()
    window.scrollTo({ top: 0, behavior: 'instant' })
    if (appConfigured && !voicesLoaded) loadSavedVoices({ silent: true })
  } else {
    $('#settingsLink')?.removeAttribute('aria-current')
    renderVoiceDropdown()
    if (/^#(sarvamJourney|svc-\d\d)$/.test(location.hash)) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' })
    }
  }
}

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
  el.hidden=!el.textContent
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
    headers:{'X-Munim':'browser','X-Munim-Session':token||'','Content-Type':blob?(body.type||'audio/wav'):'application/json'},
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
  const guest=!!config.guest
  const readOnly=guest && !config.publicCalls
  demo=guest
  appConfigured = !readOnly && Boolean(config.configured)
  builtinVoices = Array.isArray(config.voices) && config.voices.length ? config.voices : DEFAULT_BUILTIN_VOICES
  $('#setup').hidden=false
  $('.voiceStage').hidden=false
  $('#dictate').disabled=!config.configured
  if (!config.configured) $('#voiceHint').textContent=readOnly?'Type a sample request below. Recording is off in this demo.':'Voice input is unavailable. The owner needs to configure SARVAM_API_KEY.'
  $('#sarvamOpts').hidden=!config.configured && !guest
  $('#settingsSetupHint').hidden=config.configured
  if (guest) {
    $('#settingsSetupHint').hidden=false
    $('#settingsSetupHint').textContent=appConfigured
      ? 'Cloned voices are shared publicly. Other visitors can use them to generate speech. Only the owner can delete voices.'
      : 'Browse available voices. Voice creation and previews are currently off.'
    if (!appConfigured) loadSavedVoices({ silent: true })
  }
  renderVoiceDropdown()
  renderSettingsVoices()
  $('#voiceOutput').onchange=()=>{
    const sel=$('#voiceOutput')
    if (sel.value===CREATE_VOICE_VALUE) {
      sel.value=selectedVoice
      location.hash='#settings'
      return
    }
    saveSelectedVoice(sel.value)
  }
  const f=$('#brief').elements
  if (!appConfigured) {
    $('#voiceSetupHint').hidden=guest
    $('#billFile').disabled=true
    $('#chooseBill').disabled=true
    $('#cloneRecordBtn').disabled=true
    $('#chooseCloneFile').disabled=true
    $('#cloneFile').disabled=true
    $('#cloneSubmitBtn').disabled=true
    $('#refreshVoices').disabled=!guest
    if (guest) $('#refreshVoices').onclick=()=>task(()=>loadSavedVoices(),$('#refreshVoices'))
    $('#previewText').disabled=true
    if (guest) $('#billStatus').textContent='Bill processing is currently off.'
  }
  if (config.configured) {
    $('#retryBrief').hidden=false
    $('#retryBrief').onclick=async()=>{
      if (recording || micBusy || working) return
      await task(()=>interpretNote(false),$('#retryBrief'))
      if (inPhoneMode()) updateDial()
    }
    $('#retryAudio').onclick=()=>task(()=>recognizeNote(),$('#retryAudio'))
  }
  if (appConfigured) {
    $('#chooseBill').onclick=()=>$('#billFile').click()
    $('#billFile').onchange=e=>{
      const file=e.target.files?.[0]
      resetBill()
      if (file) task(()=>parseBillFile(file))
    }
    $('#clearBill').onclick=()=>resetBill()
    $('#refreshVoices').onclick=()=>task(()=>loadSavedVoices(),$('#refreshVoices'))
    $('#cloneRecordBtn').onclick=()=>task(()=>recordCloneSample($('#cloneRecordBtn')))
    $('#chooseCloneFile').onclick=()=>$('#cloneFile').click()
    $('#cloneFile').onchange=e=>{
      const file=e.target.files?.[0]
      if (!file) return
      const mime=normalizeAudioMime(file)
      if (!mime) {
        setCloneStatus('Unsupported audio format. Choose WAV, MP3, M4A, OGG, or WebM.',true)
        e.target.value=''
        return
      }
      if (file.size>5000000) {
        setCloneStatus('Audio file is too large. Keep samples under 5 MB (10–15 seconds).',true)
        e.target.value=''
        return
      }
      if (file.size<500) {
        setCloneStatus('Audio file is empty. Try a 10–15 second recording.',true)
        e.target.value=''
        return
      }
      const kb=(file.size/1024).toFixed(0)
      setCloneSample(new Blob([file],{type:mime}),`${file.name} · ${kb} KB`)
    }
    $('#cloneClearBtn').onclick=()=>{
      clearCloneSample()
      setCloneStatus('')
      if ($('#cloneDoneBar')) $('#cloneDoneBar').hidden=true
    }
    $('#cloneForm').onsubmit=e=>{
      e.preventDefault()
      task(()=>submitVoiceClone($('#cloneSubmitBtn')))
    }
    loadSavedVoices({ silent: true })
  }
  $('.voicesPanel').onclick=event=>{
    const btn=event.target.closest('button[data-voice-action]')
    if (!btn) return
    const action=btn.dataset.voiceAction
    if (action==='select') {
      saveSelectedVoice(btn.dataset.voiceVal)
      return
    }
    if (action==='preview') {
      const val=btn.dataset.voiceVal
      const text=$('#previewText')?.value?.trim() || 'Namaste ji, main Munim bol raha hoon. Sab milakar best rate kya hoga?'
      const language=$('#cloneLang')?.value || 'hi-IN'
      const body=val.startsWith('cloned:')
        ? { text, language, voiceId: val.slice(7), speaker: 'shubh' }
        : { text, language, voiceId: '', speaker: val === 'builtin:priya' ? 'priya' : 'shubh' }
      task(()=>play('voices/preview',body),btn)
      return
    }
    if (action==='delete' && !guest) {
      const id=btn.dataset.voiceId
      const name=btn.dataset.voiceName||'this voice'
      if (!confirm(t('Delete cloned voice "{0}" from Sarvam Content Studio?',name))) return
      task(async()=>{
        await api('voices/delete',{id})
        savedVoices=savedVoices.filter(v=>v.id!==id)
        if (selectedVoice==='cloned:'+id) saveSelectedVoice(DEFAULT_VOICE)
        else {
          renderVoiceDropdown()
          renderSettingsVoices()
        }
        $('#voicesListStatus').textContent='Deleted cloned voice.'
      },btn)
    }
  }
  function clearRequestError() {
    f.request.removeAttribute('aria-invalid')
    $('#requestError').hidden=true
  }
  f.request.oninput=()=>{
    lastDetectedLang=''
    interpreted=null
    voiceStatus('')
    $('#engineBadge').hidden=true
    $('#detectedGoal').hidden=true
    clearRequestError()
    pendingNote=false
    if (billAnchor) resetBill()
  }
  const mode=$('#mode'), dial=$('#start'), agree=$('#consent')
  // Move the same submit control so its review, consent and busy state survive resizing.
  const mobileActions=dial.parentElement
  const desktop=window.matchMedia('(min-width: 761px)')
  function placeSubmit() {
    if (desktop.matches) $('#brief .requestPanel').append(dial)
    else mobileActions.append(dial)
  }
  desktop.addEventListener('change',placeSubmit)
  placeSubmit()
  mode.value='phone'
  const inPhoneMode=()=>mode.value==='phone'
  const currentReview=()=>interpreted?.text===f.request.value.trim()?interpreted:null
  function updateGoal(event) {
    $('#detectedGoal').hidden=true
    if (event?.isTrusted && currentReview()?.reviewId) voiceStatus('Goal selected · '+goalName())
    const stock=f.goal.value==='availability'
    if (stock && billAnchor) resetBill()
    showRequest()
  }
  function currentBrief() {
    const fields=currentReview()?.fields??typedRequest(f.request.value.trim(),config.today)
    return requestBrief(fields,f.goal.value,billAnchor?.total)
  }
  function showRequest() {
    const b=currentBrief()
    const reviewed=!!currentReview()?.reviewId
    $('#requestPreview').hidden=!f.request.value.trim() || (inPhoneMode() && !reviewed)
    $('#previewHeading').textContent=reviewed?'AI-reviewed vendor request':'Vendor request'
    $('#retryBrief').textContent=reviewed?'Review again with AI (uses credits)':'Review with AI (uses credits)'
    $('#budgetWarning').hidden=!needsBudgetReview(b)
    $('#vendorRequest').textContent=[b.request,b.locality,b.date,b.start && b.start+'-'+b.end+' IST'].filter(Boolean).join(' / ')
    $('#privateTerms').textContent=[b.target && t('Target {0}',price(b.target)),b.ceiling && t('Private limit {0}',price(b.ceiling))].filter(Boolean).join(' / ')
  }
  for (const radio of f.goal) radio.onchange=updateGoal
  $('#brief').addEventListener('input',()=>{
    showRequest()
    $('#count').textContent=f.request.value.length+' / '+f.request.maxLength
    if (f.request.value.trim()) clearRequestError()
  })
  updateGoal()
  f.request.setAttribute('aria-required','true')

  const {missing,contacts,single,dialingAllowed=true,historyReady=true}=config.phone
  if (single) $('#checkCampaign').textContent='Check call setup'
  const numbers=$('#recipients')
  $('#savedNumbers').innerHTML=contacts.map((c,i)=>`<label class="contact">
    <input type="checkbox" id="tester${i}"><strong><bdi data-user-text>${escape(c.label)}</bdi></strong><small>Contact ${i+1}</small></label>`).join('')
  const picker=$('#pickContacts'), picked=$('#pickedNumbers')
  function addChoice(number,checked) {
    let input=picked.querySelector('input[value="'+number+'"]')
    if (!input) {
      const row=document.createElement('div')
      row.className='recipientRow'
      row.innerHTML='<label class="contact"><input type="checkbox"><bdi dir="ltr" data-user-text></bdi></label><button type="button">Remove</button>'
      input=row.querySelector('input')
      input.value=number
      row.querySelector('bdi').textContent=number
      const remove=row.querySelector('button')
      remove.setAttribute('aria-label','Remove '+number)
      remove.onclick=()=>{
        const next=row.nextElementSibling || row.previousElementSibling
        row.remove()
        if (!picked.childElementCount) $('#pickerStatus').textContent=''
        agree.checked=false
        updateDial()
        const focusTarget=next?.querySelector('button') || $('#recipientNumbers')
        focusTarget.focus()
      }
      picked.append(row)
    }
    if (checked) input.checked=true
  }
  $('#addNumbers').onclick=()=>{
    const input=$('#recipientNumbers')
    if (!input.value.trim() || recipients().error) {
      updateDial()
      input.focus()
      return
    }
    for (const number of mobileList(input.value)) addChoice(number,true)
    input.value=''
    input.dispatchEvent(new Event('input',{bubbles:true}))
    input.focus()
  }
  picker.hidden=!navigator.contacts?.select || !window.isSecureContext
  picker.onclick=async()=>{
    picker.disabled=true
    try {
      const choices=await pickMobiles(navigator.contacts)
      for (const number of choices) addChoice(number,false)
      $('#pickerStatus').textContent=choices.length?'Tick the numbers you want to call.':'No supported Indian mobile numbers selected.'
    } catch(err) {
      if (err.name!=='AbortError') $('#pickerStatus').textContent='Contact selection unavailable. Type or paste numbers instead.'
    } finally {picker.disabled=false}
  }
  const tag=$('#recipientCount')
  function recipients() {
    const saved=contacts.filter((c,i)=>$('#tester'+i)?.checked)
    try {
      const checked=[...picked.querySelectorAll('input:checked')].map(el=>el.value)
      const typed=mobileList([$('#recipientNumbers').value,...checked].join(','))
      const selected=[...saved,...typed.map(number=>({number,label:number}))]
      if (selected.length>5) throw Error('Choose up to five recipients.')
      return {selected,error:''}
    } catch(err) {return {selected:[],error:err.message}}
  }
  let verified=false
  function updateDial() {
    const {selected,error}=recipients()
    const n=selected.length
    tag.textContent=error?'Check number':n+' selected'
    if ($('#recipientError')) {
      $('#recipientError').textContent=error
      $('#recipientNumbers').setAttribute('aria-invalid',String(!!error))
    }
    if (readOnly) return
    if (!historyReady || !dialingAllowed) {
      dial.disabled=true
      dial.textContent=historyReady?'Outbound calls disabled':'Set up campaign storage first'
      return
    }
    if (!currentReview()?.reviewId) {
      dial.disabled=!config.configured || !f.request.value.trim() || !!currentReview()?.fields.clarification?.trim()
      dial.textContent=currentReview()?.fields.clarification?.trim()?'Clarify your request above':'Review with AI (uses credits)'
      return
    }
    dial.disabled=!!error || !verified || !n || !agree.checked
    dial.textContent=
      !n||error?'Enter a valid recipient':!verified?'Check setup above to continue':
      !agree.checked?'Confirm permission above':n===1?'Place 1 call':'Place '+n+' calls'
  }
  $('#checkCampaign').onclick=()=>task(async()=>{
    verified=false
    updateDial()
    $('#phoneInfo').textContent=single?'Checking callbacks…':'Checking Sarvam campaign…'
    try {
      await api('phone/check')
      if (!inPhoneMode()) return
      verified=true
      markSetupModel('voice-agents')
      $('#phoneInfo').textContent=single
        ? 'Both callback routes reached Munim. Verify the published agent’s tool URLs before dialing.'
        : 'Active campaign · agent matched. Verify dial window and HTTPS tools in Sarvam.'
      updateDial()
    } catch(err) {
      $('#phoneInfo').textContent=err.message
    }
  },$('#checkCampaign'))
  agree.onchange=updateDial
  $('#brief').oninput=e=>{
    if (inPhoneMode() && e.target!==agree) {
      agree.checked=false
      updateDial()
    }
  }
  mode.onchange=()=>{
    const phone=inPhoneMode()
    showRequest()
    numbers.hidden=numbers.disabled=!phone
    verified=false
    agree.checked=false
    $('#phoneSetup').hidden=!phone || readOnly
    setStatus('')
    if (readOnly) {
      dial.disabled=true
      dial.textContent=phone?'Call vendors':'Create 3 vendor rooms →'
      $('#hint').textContent='This demo is read-only. Open Campaigns to explore past negotiations, conversations and prices.'
      return
    }
    if (phone) {
      $('#hint').textContent=guest?'AI review and calls use credits. Campaigns, prices and conversations are public. Phone numbers are masked in history.':historyReady?'AI review and calls use credits. Review the goal and vendor message before confirming. Campaign history saves numbers, outcomes and prices.':'Set SUPABASE_URL and SUPABASE_SECRET_KEY on the server to save campaign history.'
      $('#phoneInfo').textContent=missing.length?'Set in .env and restart: '+missing.join(', '):single?'Ready for a callback check.':'Ready for a read-only campaign check.'
      $('#checkCampaign').disabled=!!missing.length
      updateDial()
      return
    }
    dial.disabled=false
    dial.textContent='Create 3 vendor rooms →'
    $('#hint').textContent='Practice with manual replies. No calls are placed.'
  }
  mode.onchange()
  $('#brief').onsubmit=async e=>{
    e.preventDefault()
    if (readOnly || recording||working||micBusy) return
    if (!f.request.value.trim()) {
      $('#requestError').hidden=false
      f.request.setAttribute('aria-invalid','true')
      f.request.focus()
      return
    }
    if (inPhoneMode() && !currentReview()?.reviewId) {
      if (!config.configured) return notice('Connect Sarvam to review the request before calling.')
      if (currentReview()?.fields.clarification?.trim()) return f.request.focus()
      await task(()=>interpretNote(false),dial)
      if (inPhoneMode()) updateDial()
      if (currentReview()?.reviewId) $('#requestPreview').scrollIntoView({block:'center'})
      return
    }
    if (pendingNote) return notice('Review the transcript or edit your request before starting.')
    const brief=currentBrief()
    if (needsBudgetReview(brief)) {
      f.request.focus()
      return notice($('#budgetWarning').textContent)
    }
    if (!brief.request || brief.request.length>600) return notice('Keep the vendor request between 1 and 600 characters.')
    await task(async()=>{
      const phone=inPhoneMode()
      const {selected:chosen,error}=phone?recipients():{selected:[]}
      if (error) throw Error(error)
      if (phone && !historyReady) throw Error('Set up campaign history before calling.')
      if (phone && !dialingAllowed) throw Error('Outbound calls are disabled on this server.')
      if (phone && (!verified || !chosen.length || !agree.checked)) throw Error('Check phone setup, select a contact and confirm permission.')
      if (phone && !confirm(t('Place real calls to {0}?',chosen.map(c=>c.label).join(', '))+'\n'+
          [goalName(),brief.request,brief.locality,brief.date,brief.start,brief.end,brief.target && t('Target {0}',price(brief.target)),brief.ceiling && t('Private limit {0}',price(brief.ceiling))].filter(Boolean).join(' · ')+' · '+t('This uses paid credits.'))) return
      if (phone) {
        verified=false
        agree.checked=false
        $('#phoneInfo').textContent='Submitting once… If delivery is uncertain, check Sarvam call logs before retrying.'
      }
      const voice=voicePayload()
      const {owner}=await api('start',{
        brief,
        reviewId:phone?currentReview()?.reviewId:undefined,
        live:phone,
        phone,
        approved:phone,
        contacts:chosen.map(c=>c.id||{number:c.number}),
        advisorModel:$('#advisorModel').value,
        voiceId:voice.voiceId,
        voiceSpeaker:voice.voiceSpeaker,
        subtitleLang:$('#subtitleLang').value,
        anchor:billAnchor,
        usedModels:[...setupUsedModels]
      })
      location.hash=owner
    },$('#start'))
    if (inPhoneMode()) updateDial()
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
    const res=await api('document?name='+encodeURIComponent(file.name)+'&lang=indic', file)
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

async function recordCloneSample(btn) {
  if (recording) return recording()
  if (micBusy) return
  silence()
  const waveEl=$('#settingsWaves')
  const finish=await capture(()=>recording?.(), false, levels=>updateWaveBars(waveEl, levels))
  const startedAt=Date.now()
  btn.textContent='● Stop sample'
  btn.classList.add('recording')
  setCloneStatus('Speak naturally for 10–15 seconds, then tap Stop.')
  recording=async()=>{
    recording=null
    micBusy=true
    btn.disabled=true
    btn.textContent='Processing…'
    try {
      const clip=await finish()
      const secs=Math.max(1,Math.round((Date.now()-startedAt)/1000))
      const kb=(clip.size/1024).toFixed(0)
      setCloneSample(clip,`Recorded sample · ~${secs}s · ${kb} KB`)
      setCloneStatus('Sample ready! Listen back above, enter a name, and click Clone voice.')
    } catch (e) {
      setCloneStatus(e.message,true)
      notice(e.message)
    } finally {
      micBusy=false
      updateWaveBars(waveEl, null)
      btn.classList.remove('recording')
      btn.textContent='Record sample (12s)'
      btn.disabled=false
    }
  }
}

async function submitVoiceClone(btn) {
  const name=$('#cloneName').value.trim()
  if (!name) {
    $('#cloneName').focus()
    throw Error('Enter a name for your voice.')
  }
  if (!cloneClip) throw Error('Record or upload a 10–15 second audio sample first.')
  if (!confirm('I have permission to clone this voice and let other visitors generate speech with it. Continue?')) return
  const lang=$('#cloneLang')?.value || 'hi-IN'
  const origLabel=btn.textContent
  btn.disabled=true
  btn.textContent='Cloning…'
  setCloneStatus('Sending sample to Sarvam Content Studio…')
  try {
    const created=await api('voices/create?consent=true&name='+encodeURIComponent(name)+'&lang='+encodeURIComponent(lang), cloneClip)
    markSetupModel('content-studio')
    const entry={ id: created.id, name: created.name || name, language: created.language || lang }
    savedVoices=[entry, ...savedVoices.filter(v=>v.id!==entry.id)]
    voicesLoaded=true
    saveSelectedVoice('cloned:'+entry.id)
    clearCloneSample()
    $('#cloneName').value=''
    setCloneStatus(`Voice "${entry.name}" cloned and selected!`)
    if ($('#cloneDoneBar')) $('#cloneDoneBar').hidden=false
  } catch (e) {
    setCloneStatus(e.message,true)
    throw e
  } finally {
    btn.textContent=origLabel
    btn.disabled=!cloneClip || !appConfigured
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
    ${t.translationError?'<small>Translation unavailable</small>':''}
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
  return `<details id="d${c.id}" ${state.phone && state.calls.length===1?'open':''}><summary>Conversation · ${c.turns.length} turns</summary>${transcript(c)}</details>`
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
    <div class="deskActions">${active?'<button data-action="stop">Stop all</button>':''} <button data-action="cowork">Copy Cowork brief</button> <button data-action="delete">${state.phone?'Leave live view':'End & clear'}</button></div></div>
    ${state.live?'<details id="models"><summary>Sarvam AI</summary>'+renderStackBar(state.usedModels)+'</details>':''}
    <div class="terms"><bdi data-user-text>${escape(state.scope)}</bdi> <strong>${[state.brief.target?'Target '+price(state.brief.target):'',state.brief.ceiling?'Private limit '+price(state.brief.ceiling):''].filter(Boolean).join(' · ')}</strong></div>
    ${state.anchor?`<div class="anchorBanner"><strong>Document AI bill anchor (Sarvam Vision):</strong> ${escape(state.anchor.vendor||'Past bill')} · ${price(state.anchor.total)} ${state.anchor.summary?'· '+escape(state.anchor.summary):''}${state.anchor.items?.length?' · '+state.anchor.items.length+' line item(s) extracted':''}</div>`:''}
    ${booking()}
    ${state.phone?`<div class="panel phoneResults" role="status"><strong>${escape(state.notice||'Waiting for campaign status')}</strong><p>Results are saved in Campaigns. Leaving this view keeps monitoring active. Manage queued calls in Sarvam Voice Agents.</p><a class="button" href="/campaigns/${encodeURIComponent(state.historyId||'')}">View campaign report</a></div>`:''}
    ${state.live?`<div class="toolbar">
      <strong>Subtitles (Mayura):</strong>
      <select id="liveSubLang" aria-label="Subtitle language">
        ${languageOptions(subLang)}
      </select>
      <button class="translateButton" data-action="translate">${translateLabel}</button>
      <button data-action="romanize">Transliterate (Roman)</button>
      <small>Uses Sarvam credits.</small>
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
       calls.some(c=>c.vendorPriceVerified)?'<p>Vendor prices are verified. Reconfirm terms before ordering.</p>':
       '<p>No comparable quotes yet. Vendors must confirm the full price and requested terms.</p>'}
    ${[...eligible,...calls.filter(c=>c.reason)].map((c,i)=>`<div class="quote">
      <strong>${c.reason?'':(i+1)+'. '}${escape(c.name)}</strong><b>${c.vendorPriceVerified?price(c.total)+' · verified quote':state.phone && c.total && !c.receipt?.finalQuote?price(c.total)+' · unverified':c.proof!=null?price(c.total):'—'}</b>
      <small>${escape(c.reason||'Valid until '+at(c.expires)+' IST')}${c.receipt?.earliestSlot?' · '+escape(c.receipt.earliestSlot):''}</small>
      ${c.proof!=null && c.turns[c.proof]?`<button data-action="proof" data-id="${c.id}">Text proof</button>`:''}
      ${canBook && !c.reason?`<button class="primary" data-action="book" data-id="${c.id}" data-revision="${c.proof}">Confirm booking</button>`:''}</div>`).join('')}
    ${state.live?`<div class="toolbar">
      <strong>Deal Advisor (Token Factory):</strong>
      <select id="liveAdvisorModel" aria-label="Token Factory model">
        ${advisorOptions(advModel)}
      </select>
      <button class="primary" data-action="advise">Get AI Deal Advice</button>
    </div>`:''}
    ${adviceCard(state.advice)}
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
          <div class="actions"><button type="button" data-action="speak">▶ Hear Munim${state.voiceId?' (Cloned)':state.voiceSpeaker==='priya'?' (Female)':''}</button>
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
  const open=[...document.querySelectorAll('#room details[open][id]')].map(d=>d.id)
  const vendorCall=state.vendor!==undefined && state.calls[0]
  $('#historyButton').hidden=!!vendorCall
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

let interpreted=null
let pendingNote=false, pendingAudio, lastDetectedLang=''
function voiceStatus(message) {
  $('#voiceStatus').hidden=!message
  $('#voiceStatus').textContent=message
}

function invalidateNote(message) {
  interpreted=null
  $('#detectedGoal').hidden=true
  pendingNote=true
  voiceStatus(message)
  $('#consent').checked=false
  $('#brief').dispatchEvent(new Event('input',{bubbles:true}))
}

async function interpretNote(fromVoice=true) {
  const form=$('#brief'), f=form.elements
  const text=f.request.value.trim()
  if (!text) throw Error('Enter what you heard or record another request.')
  invalidateNote('Understanding your request with Sarvam 105B…')
  $('#retryBrief').disabled=true
  f.request.readOnly=true
  try {
    const before=new FormData(form)
    const {fields,reviewId}=await api('brief',{text,language:lastDetectedLang})
    const now=new FormData(form)
    if ([...before.keys()].some(key=>now.get(key)!==before.get(key))) {
      throw Error('Your form changed. Review your edits before interpreting again.')
    }
    markSetupModel('sarvam-105b')
    if (!reviewId) {
      interpreted={text,fields,reviewId:null}
      voiceStatus(fields.clarification?.trim() || 'Review the request again before calling.')
      form.dispatchEvent(new Event('input',{bubbles:true}))
      f.request.focus()
      return
    }
    if (!fields.request?.trim()) throw Error('Please include the product or service you need.')
    const goal=Array.from(f.goal).find(radio=>radio.value===fields.goal)
    if (!goal) throw Error('Choose a goal for your request.')
    if (fromVoice && billAnchor) resetBill()
    interpreted={text,fields,reviewId}
    goal.checked=true
    goal.dispatchEvent(new Event('change'))
    $('#detectedGoal').hidden=false
    pendingNote=false
    form.dispatchEvent(new Event('input',{bubbles:true}))
    const langTag=fromVoice && lastDetectedLang && lastDetectedLang!=='unknown' ? ` (${lastDetectedLang})` : ''
    voiceStatus(fields.clarification?.trim() || `AI review complete${langTag} · ${goalName()}`)
  } catch (err) {
    voiceStatus('Review your request or try interpreting it again.')
    throw err
  } finally {
    $('#retryBrief').disabled=false
    f.request.readOnly=false
  }
}

async function recognizeNote() {
  const mic=$('#dictate')
  mic.disabled=true
  $('#retryAudio').hidden=true
  $('#retryBrief').disabled=true
  $('#engineBadge').hidden=true
  invalidateNote('Listening back with Sarvam Dictate & Saaras…')
  try {
    const {text, language, engine}=await api('transcribe?lang=unknown',pendingAudio)
    lastDetectedLang=language||''
    markSetupModel(engine||'dictate')
    interpreted=null
    $('#request').value=text
    $('#brief').dispatchEvent(new Event('input',{bubbles:true}))
    if ($('#engineBadge')) {
      $('#engineBadge').textContent=engine?.startsWith('dictate')?'Sarvam Dictate':'Sarvam Saaras v4'
      $('#engineBadge').hidden=false
    }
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
    $('#engineBadge').hidden=true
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
      if (!token && !pendingAudio && $('#engineBadge').hidden)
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
        if (!confirm(t(state.phone?'Leave this view? Calls and campaign history will continue.':'Clear these rooms permanently?'))) return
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
  if (campaignsPage) return
  if (roomToken()!==token) location.reload()
  else applyRoute()
}
async function init() {
  if (campaignsPage) {
    $('#settingsLink').href='/#settings'
    $('#historyButton').setAttribute('aria-current','page')
    initCampaignPicker(api)
    return initHistory(api)
  }
  if (!token) {
    const response=await fetch('/config')
    if (!response.ok) {
      setStatus('Offline',false)
      throw Error((await response.json()).error)
    }
    const config=await response.json()
    await setup(config)
    initCampaignPicker(api)
    applyRoute()
    return
  }
  initCampaignPicker(api)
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
  if (campaignsPage) return
  if (!token && $('#setup').hidden && $('#settings').hidden) init().catch(e=>notice(e.message))
  if (token) (state ? refresh() : init()).catch(e=>notice(e.message))
})

function initChapters() {
  const journey = document.getElementById('sarvamJourney')
  const chapters = Array.from(document.querySelectorAll('.cinemaChapter'))
  if (campaignsPage || token || !journey || !chapters.length) return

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
