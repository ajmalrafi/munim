const $=selector=>document.querySelector(selector)
const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money=value=>value==null?'—':'₹'+Number(value).toLocaleString('en-IN')
const stamp=value=>{
  if (!value) return '—'
  const time=new Date(typeof value==='string' && !/Z$|[+-]\d\d:\d\d$/.test(value)?value+'Z':value)
  return Number.isFinite(time.getTime())?time.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'})+' IST':'—'
}
const duration=value=>{
  if (value==null) return '—'
  const sec=Math.round(value)
  return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')
}
const headings=['Recipient','Outcome','Duration','Opening','Last offer','Verified','Saved']
const lastOffer=c=>c.verified??c.closing??c.quoted
export const translateLabel=`<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <path d="M2 5h13M8.5 2v3m4 0c-1 5-4.5 9-10 12M5 9c1.5 3 3.5 5 6 6M12 22l5-12 5 12m-8-4h6"/>
</svg><span>Translate</span>`
export const languageOptions=selected=>[['en','English'],['hi','Hindi'],['ta','Tamil'],['te','Telugu'],['kn','Kannada'],['ml','Malayalam'],['mr','Marathi'],['bn','Bengali'],['gu','Gujarati'],['pa','Punjabi'],['od','Odia'],['ur','Urdu'],['as','Assamese']]
  .map(([code,label])=>`<option value="${code}-IN" ${selected===code+'-IN'?'selected':''}>${label}</option>`).join('')
export const advisorOptions=selected=>[['gemma4','Gemma 4 31B'],['deepseekv4.1-flash-1017','DeepSeek V4.1 Flash'],['qwen38-27b','Qwen 3.8 27B'],['glm5.3-flash','GLM-5.3 Flash'],['sarvam-105b','Sarvam 105B']]
  .map(([id,label])=>`<option value="${id}" ${id===selected?'selected':''}>${label}</option>`).join('')
export function adviceCard(advice) {
  return advice?`<div class="advisorCard" data-user-text>
    <h3>${esc(advice.winner||'Recommendation')} <span class="pill audit">${esc(advice.model)}</span></h3>
    <p>${esc(advice.verdict)}</p>
    <p><strong>Risks</strong> ${esc(advice.risk_note)}</p>
    <p><strong>Next step</strong> ${esc(advice.next_move)}</p>
  </div>`:''
}

function row(call,index) {
  const values=[call.number,call.outcome,duration(call.duration),money(call.opening),money(lastOffer(call)),money(call.verified),money(call.savings)]
  const info=[call.detail,call.closing && !call.verified && 'Spoken offer · unverified',
    call.quoted && call.quoted!==lastOffer(call) && 'Last tool record '+money(call.quoted),
    call.availability,call.slot,...(call.fees||[]).map(f=>f.type+' '+money(f.amount))].filter(Boolean)
  return `<div class="historyCall" data-user-text>
    <b>Vendor ${String.fromCharCode(65+index)}</b>
    <div class="historyValues">${values.map((v,i)=>`<span data-field="${headings[i]}">${esc(v)}</span>`).join('')}</div>
    <div class="historyDetail">${esc(info.join(' · '))}</div>
    ${call.attemptId && (call.interactionId || call.outcome==='Answered')?
      call.turns ? `<div class="historyActions">
        <select aria-label="Translation language">${languageOptions(call.language||'en-IN')}</select>
        <button type="button" class="translateButton" data-translate="${index}">${translateLabel}</button>
        <small role="status">Uses Sarvam credits.</small></div>
        <details class="historyConversation" open><summary>Conversation · ${call.turns.length} turns</summary>
        ${call.turns.map(t=>`<p><strong>${esc(t.speaker)}</strong> <bdi dir="auto">${esc(t.text)}</bdi>
          ${t.translation?`<span class="subtitle" dir="auto">${esc(t.translation.text)}</span>`:t.translationError?'<small>Translation unavailable</small>':''}</p>`).join('')}</details>`
      : `<button type="button" data-conversation="${index}">View conversation and prices</button><small role="status"></small>` : ''}
    ${call.attempts.length?`<details class="attempts"><summary>Attempt details (${call.attempts.length})</summary>
      ${call.attempts.map(a=>`<p>${esc([stamp(a.started),a.ended&&'Ended '+stamp(a.ended),a.outcome,duration(a.duration),a.language,a.reason].filter(Boolean).join(' · '))}<br>Attempt ${esc(a.id)}</p>`).join('')}</details>`:''}
  </div>`
}

function campaignSummary(item) {
  const counts=new Map()
  for (const c of item.calls) counts.set(c.outcome,(counts.get(c.outcome)||0)+1)
  const quotes=item.calls.map(c=>c.verified).filter(v=>v!=null)
  const offers=item.calls.map(lastOffer).filter(v=>v!=null)
  return `<div class="campaignSummary">
    <span class="historyStamp">${esc(stamp(item.created))} · ${esc(item.mode)} · ${esc(item.status)}</span>
    <strong data-user-text dir="auto">${esc(item.request||'Vendor enquiry')}</strong>
    <div class="outcomes">${[...counts].map(([name,n])=>`<span>${n} ${esc(name)}</span>`).join('')}
      ${quotes.length?`<b>Best verified ${money(Math.min(...quotes))}</b>`:offers.length?`<b>Lowest reported ${money(Math.min(...offers))} · unverified</b>`:''}</div>
  </div>`
}

export function campaignLink(item,offset=0) {
  return `<a class="historyCard campaignLink" href="/campaigns/${encodeURIComponent(item.id)}${offset?'?offset='+offset:''}">
    ${campaignSummary(item)}<span class="openReport">View report →</span></a>`
}

export function campaignCard(item) {
  const summary=[item.goal,item.locality,item.date,item.start&&item.start+'–'+item.end+' IST',
    item.target?'Target '+money(item.target):'',item.ceiling?'Limit '+money(item.ceiling):'',item.persona].filter(Boolean)
  const attempts=item.calls.reduce((sum,c)=>sum+c.attempts.length,0)
  const durations=item.calls.flatMap(c=>c.attempts.length?c.attempts.map(a=>a.duration):[c.duration]).filter(Number.isFinite)
  const stats=[['Vendors',item.calls.length],['Attempts',attempts],['Total duration',duration(durations.length?durations.reduce((a,b)=>a+b,0):null)],['Verified quotes',item.calls.filter(c=>c.verified!=null).length]]
  return `<article class="historyCard" data-id="${esc(item.id)}">
    ${campaignSummary(item)}
    <div class="historyBody">
      <p data-user-text>${esc(summary.join(' · '))}</p>
      <dl class="campaignStats">${stats.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
      <h2>Vendor results</h2>
      <div class="historyValues historyLabels">${headings.map(h=>'<span>'+h+'</span>').join('')}</div>
      ${item.calls.map(row).join('')}
      ${item.goal!=='availability' && item.calls.some(c=>lastOffer(c)||c.opening||c.outcome==='Answered')?`
        <section class="historyAnalysis">
          <h3>Deal analyser</h3>
          <div class="historyActions">
            <select aria-label="Deal adviser model">${advisorOptions(item.advice?.model||'gemma4')}</select>
            <button type="button" class="primary" data-analyse>Analyse campaign</button>
            <small role="status">Uses Sarvam credits. Reconfirm past prices before ordering.</small>
          </div>
          ${adviceCard(item.advice)}
        </section>`:''}
      <small data-user-text>${esc([item.campaign&&'Campaign '+item.campaign,item.cohort&&'Batch '+item.cohort,'Run '+item.id].filter(Boolean).join(' · '))}</small>
      <button type="button" data-export="${esc(item.id)}">Download CSV</button>
    </div></article>`
}

export function campaignCsv(item) {
  const rows=[['Run','Created IST','Request','Goal','Target INR','Limit INR','Recipient','Outcome','Latest duration (seconds)','Opening INR','Last offer INR','Tool record INR','Spoken offer INR','Verified INR','Saved INR','Result','Attempt ID','Attempt start IST','Attempt outcome','Attempt seconds','Language','Reason']]
  for (const c of item.calls) {
    for (const a of c.attempts.length?c.attempts:[{}]) {
      rows.push([item.id,stamp(item.created),item.request,item.goal,item.target||'',item.ceiling||'',c.number,c.outcome,c.duration,
        c.opening,lastOffer(c),c.quoted,c.closing,c.verified,c.savings,c.detail,a.id||c.attemptId,stamp(a.started),a.outcome,a.duration,a.language,a.reason])
    }
  }
  const cell=v=>{
    let s=String(v??'')
    if (/^\s*[=+@\-]/.test(s)) s="'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }
  return rows.map(r=>r.map(cell).join(',')).join('\r\n')
}

export function initCampaignPicker(api) {
  const dialog=$('#campaignPicker'),list=$('#pickerList'),info=$('#pickerInfo'),search=$('#historySearch')
  const prev=$('#historyPrev'),next=$('#historyNext'),refresh=$('#refreshPicker')
  const requested=Number(new URLSearchParams(location.search).get('offset'))
  let offset=Number.isSafeInteger(requested)&&requested>0?requested:0
  let page={items:[],next:null},seq=0
  function draw() {
    const query=search.value.trim().toLowerCase()
    const items=page.items.filter(r=>[r.request,r.locality,r.campaign,r.cohort,...r.calls.map(c=>c.number)].join(' ').toLowerCase().includes(query))
    info.textContent=items.length?'Select a campaign for the full report.':
      page.items.length || offset?'No matching results on this page.':'No campaigns yet.'
    list.innerHTML=items.map(item=>campaignLink(item,offset)).join('')
  }
  async function load(at) {
    const request=++seq
    info.textContent='Loading campaigns…'
    prev.disabled=next.disabled=refresh.disabled=search.disabled=true
    try {
      const data=await api('history',{offset:at})
      if (request!==seq || !dialog.open) return
      page=data
      offset=at
      draw()
    } catch(error) {
      if (request===seq) info.textContent=error.message
    } finally {
      if (request===seq) {
        prev.disabled=!offset
        next.disabled=page.next==null
        refresh.disabled=search.disabled=false
      }
    }
  }
  function open() {
    dialog.showModal()
    load(offset)
  }
  dialog.onclose=()=>{
    seq++
    list.replaceChildren()
    page={items:[],next:null}
    search.value=''
    info.textContent=''
  }
  search.oninput=draw
  refresh.onclick=()=>load(offset)
  prev.onclick=()=>load(Math.max(0,offset-20))
  next.onclick=()=>load(page.next)
  $('#historyButton').onclick=open
  $('#historyBack').onclick=open
  if (/^\/campaigns\/?$/.test(location.pathname)) {
    history.replaceState(null,'','/')
    open()
  }
}

export function initHistory(api) {
  const list=$('#historyList'),info=$('#historyInfo'),refresh=$('#refreshHistory')
  const id=location.pathname.split('/')[2]
  let page={items:[]},seq=0,timer
  $('#campaignHistory').hidden=false
  document.title=$('#historyTitle').textContent+' · Munim'
  function draw() {
    const item=page.items[0]
    info.textContent=item.status==='In progress'?'Updating every 10 seconds.':'Durations are in minutes and seconds. A verified quote confirms the price. Savings require a confirmed agreement.'
    list.innerHTML=campaignCard(item)
  }
  function schedule() {
    clearTimeout(timer)
    if (page.items.some(item=>item.status==='In progress')) timer=setTimeout(()=>load(true),10000)
  }
  async function load(background=false) {
    if (page.items[0]?.busy || background && document.hidden) return schedule()
    const request=++seq
    if (!background) info.textContent='Loading campaign history…'
    refresh.disabled=true
    try {
      const data=await api('history/detail',{id})
      if (seq!==request) return
      if (data.id!==id) throw Error('Campaign unavailable. Return to the campaign list.')
      const previous=page.items[0]
      if (previous) {
        for (const [i,call] of data.calls.entries()) {
          const old=previous.calls[i]
          if (old?.turns && old.attemptId===call.attemptId) {
            call.turns=old.turns
            call.language=old.language
          }
        }
        if (JSON.stringify(data.calls)===JSON.stringify(previous.calls)) {
          if (background && data.status===previous.status) return
          data.advice=previous.advice
        }
      }
      page={items:[data]}
      draw()
    } catch(error) {
      if (request===seq) info.textContent=error.message||'Unable to load history. Try refreshing.'
    } finally {
      if (request===seq) {
        refresh.disabled=false
        schedule()
      }
    }
  }
  refresh.onclick=()=>load()
  window.addEventListener('pageshow',event=>{if (event.persisted) load()})
  window.addEventListener('online',()=>load())
  load()
  list.onclick=async e=>{
    const button=e.target.closest('[data-conversation],[data-translate],[data-analyse]')
    if (button) {
      const item=page.items.find(r=>r.id===button.closest('.historyCard').dataset.id)
      if (!item || item.busy) return
      const analyse=button.hasAttribute('data-analyse')
      const translate=button.hasAttribute('data-translate')
      const index=Number(button.dataset.conversation??button.dataset.translate)
      const call=item.calls[index]
      const choice=button.previousElementSibling?.value
      const status=button.nextElementSibling
      if ((analyse && item.advice?.model===choice) || (translate && call.language===choice && call.turns.every(t=>t.translation))) {
        status.textContent='Already shown below. No extra credits used.'
        return
      }
      const request=++seq
      refresh.disabled=true
      item.busy=true
      button.disabled=true
      status.textContent=analyse?'Analysing offers…':translate?'Translating…':'Loading conversation…'
      try {
        if (analyse) {
          const advice=await api('history/advise',{id:item.id,model:choice})
          if (request!==seq) return
          item.advice=advice
          draw()
          return
        }
        const {turns,prices}=await api(translate?'history/translate':'history/conversation',{id:item.id,index,target:choice})
        if (request!==seq) return
        call.turns=turns
        if (translate) call.language=choice
        call.opening??=prices.opening
        call.quoted??=prices.quoted
        call.closing??=prices.closing
        if (prices.detail) call.detail=prices.detail
        draw()
      } catch(err) {
        button.disabled=false
        status.textContent=err.message
      } finally {
        item.busy=false
        refresh.disabled=false
        schedule()
      }
      return
    }
    const item=page.items.find(r=>r.id===e.target.closest('[data-export]')?.dataset.export)
    if (!item) return
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob(['\uFEFF',campaignCsv(item)],{type:'text/csv;charset=utf-8'}))
    link.download='munim-'+item.id+'.csv'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }
}
