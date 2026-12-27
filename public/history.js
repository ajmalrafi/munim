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
const headings=['Recipient','Outcome','Duration','Opening','Last recorded','Verified','Saved']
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
  const values=[call.number,call.outcome,duration(call.duration),money(call.opening),money(call.quoted),money(call.verified),money(call.savings)]
  const info=[call.detail,call.availability,call.slot,...(call.fees||[]).map(f=>f.type+' '+money(f.amount))].filter(Boolean)
  return `<div class="historyCall" data-user-text>
    <b>Vendor ${String.fromCharCode(65+index)}</b>
    <div class="historyValues">${values.map((v,i)=>`<span data-field="${headings[i]}">${esc(v)}</span>`).join('')}</div>
    <div class="historyDetail">${esc(info.join(' · '))}</div>
    ${call.attemptId && (call.interactionId || call.outcome==='Answered')?
      call.turns ? `<div class="historyActions">
        <select aria-label="Translation language">${languageOptions(call.language||'en-IN')}</select>
        <button type="button" data-translate="${index}">Translate both speakers</button>
        <small role="status">Uses Sarvam credits.</small></div>
        <details class="historyConversation" open><summary>Conversation · ${call.turns.length} turns</summary>
        ${call.turns.map(t=>`<p><strong>${esc(t.speaker)}</strong> <bdi dir="auto">${esc(t.text)}</bdi>
          ${t.translation?`<span class="subtitle" dir="auto">${esc(t.translation.text)}</span>`:t.translationError?'<small>Translation unavailable</small>':''}</p>`).join('')}</details>`
      : `<button type="button" data-conversation="${index}">View conversation and prices</button><small role="status"></small>` : ''}
    ${call.attempts.length?`<details class="attempts"><summary>Attempt details (${call.attempts.length})</summary>
      ${call.attempts.map(a=>`<p>${esc([stamp(a.started),a.ended&&'Ended '+stamp(a.ended),a.outcome,duration(a.duration),a.language,a.reason].filter(Boolean).join(' · '))}<br>Attempt ${esc(a.id)}</p>`).join('')}</details>`:''}
  </div>`
}

export function campaignCard(item) {
  const counts=new Map()
  for (const c of item.calls) counts.set(c.outcome,(counts.get(c.outcome)||0)+1)
  const quotes=item.calls.map(c=>c.verified).filter(v=>v!=null)
  const summary=[item.goal,item.locality,item.date,item.start&&item.start+'–'+item.end+' IST',
    item.target?'Target '+money(item.target):'',item.ceiling?'Limit '+money(item.ceiling):'',item.persona].filter(Boolean)
  return `<details class="historyCard" data-id="${esc(item.id)}">
    <summary><span class="historyStamp">${esc(stamp(item.created))} · ${esc(item.mode)} · ${esc(item.status)}</span>
      <strong data-user-text>${esc(item.request||'Vendor enquiry')}</strong>
      <span class="outcomes">${[...counts].map(([name,n])=>`<span>${n} ${esc(name)}</span>`).join('')}
      ${quotes.length?`<b>Best verified ${money(Math.min(...quotes))}</b>`:''}</span></summary>
    <div class="historyBody">
      <p data-user-text>${esc(summary.join(' · '))}</p>
      <div class="historyValues historyLabels">${headings.map(h=>'<span>'+h+'</span>').join('')}</div>
      ${item.calls.map(row).join('')}
      ${item.goal!=='availability' && item.calls.some(c=>c.verified||c.quoted||c.opening||c.outcome==='Answered')?`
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
    </div></details>`
}

export function campaignCsv(item) {
  const rows=[['Run','Created IST','Request','Goal','Target INR','Limit INR','Recipient','Outcome','Latest duration (seconds)','Opening INR','Last offer INR','Verified INR','Saved INR','Result','Attempt ID','Attempt start IST','Attempt outcome','Attempt seconds','Language','Reason']]
  for (const c of item.calls) {
    for (const a of c.attempts.length?c.attempts:[{}]) {
      rows.push([item.id,stamp(item.created),item.request,item.goal,item.target||'',item.ceiling||'',c.number,c.outcome,c.duration,
        c.opening,c.quoted,c.verified,c.savings,c.detail,a.id||c.attemptId,stamp(a.started),a.outcome,a.duration,a.language,a.reason])
    }
  }
  const cell=v=>{
    let s=String(v??'')
    if (/^\s*[=+@\-]/.test(s)) s="'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }
  return rows.map(r=>r.map(cell).join(',')).join('\r\n')
}

export function initHistory(api) {
  const dialog=$('#campaignHistory'),list=$('#historyList'),info=$('#historyInfo'),search=$('#historySearch')
  const prev=$('#historyPrev'),next=$('#historyNext')
  let offset=0,page={items:[],next:null},seq=0
  function draw() {
    const opened=new Set([...list.querySelectorAll('.historyCard[open]')].map(el=>el.dataset.id))
    const query=search.value.trim().toLowerCase()
    const items=page.items.filter(r=>[r.request,r.locality,r.campaign,r.cohort,...r.calls.flatMap(c=>[c.number,c.outcome])].join(' ').toLowerCase().includes(query))
    info.textContent=items.length?'Latest attempt duration in min:sec. A dash means unavailable. Only verified prices count toward savings.':
      page.items.length?'No matching results on this page.':'No campaigns yet. Phone calls and campaigns will appear here.'
    list.innerHTML=items.map(campaignCard).join('')
    for (const el of list.children) el.open=opened.has(el.dataset.id)||items.length===1
  }
  async function load(at) {
    const request=++seq
    info.textContent='Loading campaign history…'
    prev.disabled=next.disabled=search.disabled=true
    try {
      const data=await api('history',{offset:at})
      if (seq!==request||!dialog.open) return
      page=data
      offset=at
      draw()
      prev.disabled=!offset
      next.disabled=page.next==null
      search.disabled=false
    } catch(error) {
      if (request===seq) info.textContent=error.message||'Unable to load history. Try refreshing.'
    }
  }
  $('#historyButton').onclick=()=>{dialog.showModal();load(0)}
  $('#closeHistory').onclick=()=>dialog.close()
  dialog.onclose=()=>{seq++;page={items:[],next:null};list.replaceChildren();search.value='';offset=0}
  search.oninput=draw
  $('#refreshHistory').onclick=()=>load(offset)
  prev.onclick=()=>load(Math.max(0,offset-20))
  next.onclick=()=>load(page.next)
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
      const request=seq
      item.busy=true
      button.disabled=true
      status.textContent=analyse?'Analysing offers…':translate?'Translating both speakers…':'Loading conversation…'
      try {
        if (analyse) {
          const advice=await api('history/advise',{id:item.id,offset,model:choice})
          if (request!==seq || !dialog.open) return
          item.advice=advice
          draw()
          return
        }
        const {turns,prices}=await api(translate?'history/translate':'history/conversation',{id:item.id,index,offset,target:choice})
        if (request!==seq || !dialog.open) return
        call.turns=turns
        if (translate) call.language=choice
        call.opening??=prices.opening
        call.quoted??=prices.quoted
        if (prices.opening || prices.quoted) call.detail='Recorded by agent · unverified'
        draw()
      } catch(err) {
        button.disabled=false
        status.textContent=err.message
      } finally {
        item.busy=false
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
