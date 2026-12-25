import {capture} from './mic.js'

const $ = s=>document.querySelector(s)
const escape = value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const price = n=>n ? '₹'+n.toLocaleString('en-IN') : '—'
const at = t=>new Date(t).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const urlFor = token=>location.origin+'/#'+token
const last = c=>c.turns.length-1
const stages = {invited:'Waiting to join',opening:'Getting price',probe:'Checking fees',counter:'Negotiating',readback:'Checking terms',quoted:'Quote received',closed:'Ended'}
const isTalking = c=>['opening','probe','counter','readback'].includes(c.stage)
const names = ['CoolFix AC','Breeze Care','Urban Air']
const token = location.hash.slice(1)
let state, signature, recording, player, autoSpeak=false, working=false
const audioCache=new Map()

function notice(message='') {
  $('#error').textContent=message
  $('#error').hidden=!message
}

async function api(path,body={},clip=false) {
  const wav=body instanceof Blob
  const res=await fetch('/'+path,{
    method:'POST',headers:{'X-Munim':'browser',Authorization:token,'Content-Type':wav?'audio/wav':'application/json'},
    body:wav ? body : JSON.stringify(body)
  })
  if (!res.ok) throw Error((await res.json()).error)
  return clip ? res.blob() : res.json()
}

function avatar(i) {
  return `<span class="avatar a${i}">${['CF','BC','UA'][i]}</span>`
}

async function setup(config) {
  $('#setup').hidden=false
  $('#status').textContent=config.configured?'Sarvam configured':'Sarvam key needed'
  const f=$('#brief').elements
  f.date.min=config.today
  f.date.value=new Date(Date.parse(config.today)+86400000).toISOString().slice(0,10)
  $('#preview').innerHTML=names.map((name,i)=>`<div class="vendor row">${avatar(i)}<strong>${name}</strong><small>Room 0${i+1}</small></div>`).join('')
  if (!config.configured) {
    $('#mode option').disabled=true
    $('#mode').value='practice'
  }
  $('#mode').onchange=()=>{
    const live=$('#mode').value==='live'
    $('#dictate').hidden=!live
    $('#hint').textContent=live ? 'Voice and text go to Sarvam. Use consenting testers.' :
      (config.configured ? 'Manual practice with structured replies.' : 'Manual replies only. Add SARVAM_API_KEY to .env and restart to enable voice.')
  }
  $('#mode').onchange()
  $('#brief').onsubmit=async e=>{
    e.preventDefault()
    if (recording||working) return
    const brief=Object.fromEntries(new FormData(e.target))
    brief.target=Number(brief.target)
    brief.ceiling=Number(brief.ceiling)
    await task(async()=>{
      const {owner}=await api('start',{brief,live:$('#mode').value==='live'})
      location.hash=owner
    },$('#start'))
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
  return c.turns.map((t,i)=>`<div class="turn ${i%2?'them':''}"><small>${escape(t.speaker)} · ${at(t.time)} IST
    ${t.recorded && state.vendor===undefined?`<button class="link" data-action="audio" data-id="${c.id}" data-index="${i}">▶ Play</button>`:''}</small>
    <div>${escape(t.text)}</div></div>`).join('')
}

function booking() {
  const b=state.booking
  if (!b) return ''
  const label={confirmed:'Booking confirmed',pending:'Waiting for vendor acceptance',declined:'Booking declined',expired:'Booking expired'}
  const vendor=state.calls.find(c=>c.id===b.id)
  return `<div class="receipt"><h2>${label[b.status]}</h2><p>${vendor.name} · ${price(b.price)} · ${at(b.resolved||b.time)} IST</p>
    ${state.vendor!==undefined && b.status==='pending' ? '<button class="primary" data-action="accept">Accept exact terms</button> <button data-action="reject">Decline / change terms</button>' : ''}
    </div>`
}

function evidence(c) {
  return `<details id="d${c.id}"><summary>Conversation · ${c.turns.length} turns</summary>${transcript(c)}</details>`
}

function customer() {
  const {calls,booking:b}=state
  const eligible=calls.filter(c=>!c.reason).sort((a,b)=>a.total-b.total||a.id-b.id)
  const best=eligible[0]
  const active=!state.phone && calls.some(c=>isTalking(c)||c.stage==='invited')
  const baseline=Math.min(...eligible.map(c=>c.opening))
  const change=best && best.opening-best.total
  return `<div class="pagehead row"><div><span class="eyebrow">Negotiation desk</span><h1>Live negotiations</h1></div>
    <div>${active?'<button data-action="stop">Stop all</button>':''} <button data-action="delete">End & clear</button></div></div>
    <div class="terms">${escape(state.scope)} <strong>Target ${price(state.brief.target)} · Limit ${price(state.brief.ceiling)}</strong></div>
    ${booking()}
    <div class="cards">${calls.map(c=>`<article class="panel">
      <div class="row">${avatar(c.id)}<h3>${c.name}</h3></div>
      <span class="tag ${isTalking(c)?'pulse':''}">${c.busy?'Thinking…':escape(c.progress||stages[c.stage])}</span>
      <div class="figures"><div><small>Opening</small><b>${price(c.opening)}</b></div><div><small>${c.proof?'Final':'Latest'}</small><b>${price(c.total)}</b></div></div>
      ${c.stage==='closed' ? `<p>${escape(c.reason)}</p>`:state.phone?'':`<div class="actions"><a class="button" href="#${c.token}" target="_blank" rel="noopener">Open room ↗</a><button data-id="${c.id}" data-action="copy">Copy link</button></div>`}
      ${c.turns.length?evidence(c):''}
    </article>`).join('')}</div>
    <section class="panel quotes"><div class="row"><h2>Quote comparison</h2><span class="tag">${eligible.length} eligible</span></div>
    ${best?`<div class="saving"><strong>${price(best.total)} · ${best.name}</strong>
       <span>${change>=0?priceChange(change)+' negotiated off opening':priceChange(-change)+' above opening'}</span>
       ${eligible.length>1?`<span>${baseline>=best.total?priceChange(baseline-best.total)+' below':priceChange(best.total-baseline)+' above'} best opening</span>`:''}</div>`:
       '<p>No comparable quotes yet. Vendors must confirm the full price and service window.</p>'}
    ${[...eligible,...calls.filter(c=>c.reason)].map((c,i)=>`<div class="quote">
      <strong>${c.reason?'':(i+1)+'. '}${c.name}</strong><b>${c.proof?price(c.total):'—'}</b>
      <small>${c.reason||'Valid until '+at(c.expires)+' IST'}</small>
      ${c.proof?`<button data-action="proof" data-id="${c.id}">${c.turns[c.proof].recorded?'▶ Audio proof':'Text proof'}</button>`:''}
      ${!state.phone && !c.reason && (!b||b.status==='declined')?`<button class="primary" data-action="book" data-id="${c.id}" data-revision="${c.proof}">Confirm booking</button>`:''}</div>`).join('')}
    <p>Booking sends the exact quote to the selected browser room for acceptance. Keep that tab open.</p></section>`
}

const priceChange=n=>'₹'+n.toLocaleString('en-IN')
function vendor(c) {
  const live=state.live
  return `<div class="narrow"><div class="pagehead"><span class="eyebrow">Vendor room 0${c.id+1}</span><h1>${c.name}</h1></div>
    <div class="terms">${escape(state.scope)}</div>${booking()}
    <section class="panel">
    ${c.stage==='invited'?`<h2>Join a test negotiation</h2>
      <p>Munim is an AI negotiating for a customer. ${live?'Sarvam processes your replies. The customer can replay voice clips and read the transcript.':'This rehearsal uses structured text replies. The customer can read your transcript.'} Session data stays on this server for up to two hours. Use fictional details.</p>
      <button class="primary" data-action="join">I agree & join</button> <button data-action="leave">Decline</button>`:
      `<div class="row"><h2>${stages[c.stage]}</h2>${isTalking(c)?'<button class="link" data-action="leave">Leave</button>':''}</div>
      ${c.stage==='closed'?`<p>${c.reason}</p>`:''}
      ${c.stage==='quoted'?`<p>Offered ${price(c.total)} · Valid until ${at(c.expires)} IST. Keep this room open for booking.</p>`:''}
      <div class="chat">${transcript(c)}</div>
      ${isTalking(c)?`<form id="reply">
        ${live?`<div class="actions"><button type="button" data-action="speak">▶ Hear Munim</button>
        <button type="button" class="primary" id="mic" data-action="mic">Speak reply</button></div>
        <input name="reply" maxlength="600" placeholder="Or type a reply in Hindi or Hinglish" required>`:
        `<label>All-inclusive price (₹)<input type="number" name="total" min="1" max="100000" required placeholder="Whole rupees"></label>
        <label><input type="checkbox" name="firm"> This is my firm price</label>`}
        <div class="actions"><button class="primary">${live?'Send reply':'Offer total'}</button>
        ${c.stage==='readback'?`<button type="button" data-action="yes">Yes · ₹${c.total}</button>`:''}
        ${live?'':'<button type="button" data-action="unclear">Travel extra</button>'}</div>
      </form>`:''}`}
    </section></div>`
}

async function refresh(snapshot) {
  const next=snapshot||await api('state')
  if (recording) return
  const value=JSON.stringify(next)
  if (signature===value) return
  signature=value
  state=next
  $('#status').textContent=state.phone?'Sarvam phone':state.live?'Sarvam live':'Rehearsal · No AI'
  const open=[...document.querySelectorAll('details[open]')].map(d=>d.id)
  const vendorCall=state.vendor!==undefined && state.calls[0]
  $('#room').innerHTML=vendorCall?vendor(vendorCall):customer()
  open.forEach(id=>{if ($('#'+id)) $('#'+id).open=true})
  const chat=$('.chat')
  if (chat) chat.scrollTop=chat.scrollHeight
  if (vendorCall && state.live && isTalking(vendorCall) && autoSpeak && !vendorCall.busy) {
    play('speak',{index:last(vendorCall)}).catch(e=>notice(e.message))
  }
}

function silence() {
  player?.pause()
  player=null
}

async function play(path,data) {
  silence()
  const key=JSON.stringify({path,data})
  if (!audioCache.has(key)) audioCache.set(key,URL.createObjectURL(await api(path,data,true)))
  if (recording) return
  player=new Audio(audioCache.get(key))
  try { await player.play() } catch { throw Error('Click playback to hear the clip.') }
}

async function microphone(button) {
  if (recording) return recording()
  silence()
  const original=button.textContent
  const turn=state?.calls[0].turns.length
  const finish=await capture(()=>recording?.())
  button.textContent='● Stop & send'
  button.classList.add('recording')
  recording=async()=>{
    recording=null
    button.disabled=true
    button.textContent='Processing…'
    try {
      const clip=await finish()
      if (token) await refresh(await api('reply?index='+turn,clip))
      else {
        const {fields,text}=await api('brief',clip)
        $('#spoken').hidden=false
        $('#summary').textContent=text+' '+fields.clarification
        for (const field of ['locality','date','start','end','target','ceiling']) {
          $('#brief').elements[field].value=fields[field]||''
        }
      }
    } catch(e) {notice(e.message)} finally {
      button.classList.remove('recording')
      button.textContent=original
      button.disabled=false
    }
  }
}

$('#dictate').onclick=e=>task(()=>microphone(e.target))
$('#room').onsubmit=e=>{
  e.preventDefault()
  const f=e.target.elements
  const data=state.live ? {text:f.reply.value} :
    {text:'₹'+f.total.value+' all inclusive'+(f.firm.checked?' fixed':''),intent:f.firm.checked?'firm':'offer',total:Number(f.total.value)}
  task(()=>reply(data),e.submitter)
}
async function reply(data) {
  silence()
  await refresh(await api('reply',{index:state.calls[0].turns.length,...data}))
}

$('#room').onclick=event=>{
  const button=event.target.closest('button')
  if (!button) return
  const action=button.dataset.action
  if (!action || recording && action!=='mic') return
  const id=Number(button.dataset.id??state.vendor)
  const c=state.calls.find(c=>c.id===id)
  task(async()=>{
    switch(action) {
      case 'copy':
        await navigator.clipboard.writeText(urlFor(c.token))
        button.textContent='Copied'
        return
      case 'delete':
        if (!confirm('Permanently clear these rooms and recordings?')) return
        await api('delete')
        location.replace('/')
        return
      case 'audio': return play('audio',{id,index:Number(button.dataset.index)})
      case 'proof':
        $('#d'+id).open=true
        $('#d'+id).querySelector('.turn:last-child').scrollIntoView({block:'center'})
        if (c.turns[c.proof].recorded) await play('audio',{id,index:c.proof})
        return
      case 'speak': return play('speak',{index:last(c)})
      case 'mic': return microphone(button)
      case 'yes': return reply({text:'हाँ',intent:'yes',total:0})
      case 'unclear': return reply({text:'Travel extra',intent:'unclear',total:0})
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

window.onhashchange=()=>location.reload()
async function init() {
  if (!token) return setup(await (await fetch('/config')).json())
  await refresh()
  async function poll() {
    if (!working && !recording) {
      try {await refresh()} catch(e) {notice(e.message)}
    }
    setTimeout(poll,1000)
  }
  setTimeout(poll,1000)
}
init().catch(e=>notice(e.message))
