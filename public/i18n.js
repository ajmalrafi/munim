import {languages} from './languages.js'

const preference='munim.pageLanguage'
const source=new WeakMap()
const attributes=['aria-label','placeholder','title','alt']
const ignore='script,style,[translate="no"],[data-user-text]'
let catalog = {}
let revision=0

function savedLanguage(){
  try {
    const code=localStorage.getItem(preference)
    if (Object.hasOwn(languages,code)) return code
  } catch {}
  return 'en'
}

// Match only complete labels. Keep variables, prices and product names intact.
const formats = [
  ['Chance of a discount: {0}%', /^([\d.]+)% budge$/],
  ['{0} selected', /^(\d+) selected$/],
  ['{0} eligible', /^(\d+) eligible$/],
  ['Conversation · {0} turns', /^Conversation · (\d+) turns$/],
  ['Yes · ₹{0}', /^Yes · ₹(\d+)$/],
  ['Line items extracted: {0}', /^(\d+) line item\(s\) extracted$/],
  ['Vendor {0}', /^Vendor ([A-E])$/],
  ['Room {0}', /^Room (0\d+)$/],
  ['Vendor room {0}', /^Vendor room (0\d+)$/],
  ['Contact {0}', /^Contact (\d+)$/],
  ['Turn {0}', /^Turn (\d+)$/],
  ['Test calls: {0}', /^Place (\d+) test calls$/],
  ['Refresh in {0} min', /^.+ · refresh in (\d+) min$/],
  ['Loaded voices: {0}', /^Loaded (\d+) .+ voice\(s\)\.$/],
  ['Cloned · {0}', /^Cloned · (.+)$/],
  ['Set in .env and restart: {0}', /^Set in \.env and restart: (.+)$/],
  ['Target {0}', /^Target (₹[\d,]+)$/],
  ['Private limit {0}', /^Private limit (₹[\d,]+)$/],
  ['{0} saved from the first offer', /^(₹[\d,]+) negotiated off opening$/],
  ['{0} above the first offer', /^(₹[\d,]+) above opening$/],
  ['{0} below the best opening price', /^(₹[\d,]+) below best opening$/],
  ['{0} above the best opening price', /^(₹[\d,]+) above best opening$/],
  ['Valid until {0} IST', /^Valid until (.+) IST$/],
  ['Offered {0}', /^Offered (₹[\d,]+)$/],
  ['Clef check: {0}% legible', /^Clef check: ([\d.]+)% legible$/],
]

export function t(key,value) {
  const result=Object.hasOwn(catalog,key)?catalog[key]:key
  return value===undefined?result:result.replace('{0}',()=>String(value))
}

export function phrase(key) {
  if (document.documentElement.lang==='en') return key
  if (Object.hasOwn(catalog,key)) return catalog[key]
  if (key.startsWith('● ') || key.startsWith('▶ ')) return key.slice(0,2)+phrase(key.slice(2))
  if (key.startsWith('Failed to fetch') || key.startsWith('NetworkError')) return t('Check your internet connection.')
  if (/^Sarvam .+ \(\d{3}\)/.test(key)) {
    return key.split('. ').map((part,i)=>i?t(part):part).join('. ')
  }
  if (key.startsWith('Prism floor guard (')) return t('Prism floor guard')+' '+phrase(key.slice(key.indexOf('(')))
  if (key.startsWith('Prism: ')) return 'Prism: '+phrase(key.slice(7))
  const ms=key.match(/^([a-z]+)(\d+ms)$/)
  if(ms) return t(ms[1])+' '+ms[2]
  const version=key.match(/^(v[0-9.]+)\. (Verify .*)$/)
  if(version) return version[1]+'. '+t(version[2])
  if(key.startsWith('. Verify '))return '. '+t(key.slice(2))
  for (const [template,match] of formats) {
    const found=match.exec(key)
    if (found) return t(template,found[1])
  }
  const prefix=key.match(/^(Prism fee risk:|Fee:|Romanized:|Subtitle|Ready to start|Total:|Line items extracted:|Prism:|Target|Private limit|Opening:|fees\/GST|Prism floor guard) (.+)$/)
  if (prefix) return t(prefix[1])+' '+phrase(prefix[2])
  const name=key.match(/^(Vendor [A-E]) · (.+)$/)
  if(name)return phrase(name[1])+' · '+phrase(name[2])
  // Punctuation and the data between labels are independent of word order.
  const decorated=key.match(/^([·▶↓●\s(]*)(.*?)(\)?[:.·\s]*)$/s)
  if (decorated && decorated[2]!==key) {
    const [,prefix,inside,suffix]=decorated
    const result=phrase(inside)
    if (result!==inside) return prefix+result+suffix
  }
  const pieces=key.split(/(\s+·\s+|\n)/)
  if (pieces.length>1) return pieces.map(piece=>piece.trim() && piece.trim()!=='·'?phrase(piece):piece).join('')
  return key
}

function replaceText(node) {
  if (!node.parentElement || node.parentElement.closest(ignore+",textarea")) return
  const original=source.get(node)??node.data
  if (!original.trim()) return
  const value=original.replace(/^(\s*)(.*?)(\s*)$/s,(_,left,label,right)=>left+phrase(label)+right)
  if (value!==node.data) {
    source.set(node,original)
    node.data=value
  }
}

function render(root) {
  if (root.nodeType===Node.TEXT_NODE) return replaceText(root)
  if (root.nodeType!==Node.ELEMENT_NODE || root.closest(ignore)) return
  const nodes=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  while(nodes.nextNode()) replaceText(nodes.currentNode)
  for (const el of [root,...root.querySelectorAll('[aria-label],[placeholder],[title],[alt]')]) {
    if (el.closest(ignore)) continue
    for (const name of attributes) {
      if (!el.hasAttribute(name)) continue
      let originals=source.get(el)
      if (!originals) source.set(el,originals={})
      originals[name]??=el.getAttribute(name)
      const value=t(originals[name])
      if (value!==el.getAttribute(name)) el.setAttribute(name,value)
    }
  }
}

export function originalText(el) {
  return source.get(el.firstChild)??el.textContent
}

export async function initLanguage(){
  const select=document.getElementById('pageLanguage')
  for (const [code,name] of Object.entries(languages)) {
    const option=new Option(name,code)
    option.lang=code
    option.dir=code==='ur'?'rtl':'ltr'
    option.setAttribute('translate','no')
    select.add(option)
  }
  const observer=new MutationObserver(records=>{
    for (const change of records) {
      for(const node of change.addedNodes) if(node.isConnected) render(node)
    }
  })
  observer.observe(document.body,{childList:true,subtree:true})
  async function change(code) {
    const request=++revision
    let messages={}
    if (code!=='en') {
      try {
        const res=await fetch('/locales/'+code+'.json')
        if (!res.ok) throw Error()
        messages=await res.json()
      } catch {
        if(request!==revision) return
        select.value=document.documentElement.lang
        document.getElementById('languageError').hidden=false
        return
      }
    }
    if (request!==revision) return
    catalog=messages
    const html=document.documentElement
    html.lang=code
    html.dir=code==='ur'?'rtl':'ltr'
    select.value=code
    document.getElementById('languageError').hidden=true
    render(html)
    try {localStorage.setItem(preference,code)} catch {}
  }
  select.addEventListener('change',()=>change(select.value))
  await change(savedLanguage())
}
