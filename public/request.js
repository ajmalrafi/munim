// Use speech metadata before the interpreter rewrites a request in English.
// Script detection is a fallback for typed requests and unknown audio.
export function requestLanguage(text,detected='') {
  const code=String(detected).toLowerCase().split(/[-_]/)[0]
  if (/^(?:hi|en|ur|te|ta|kn|ml|pa|gu|bn|mr|or|od|as|sa)$/.test(code)) return code
  if (/[\u0900-\u097f]/.test(text)) return /मला|आहे|पाहिजे|किती|साठी/.test(text)?'mr':'hi'
  if (/[\u0980-\u09ff]/.test(text)) return /[ৰৱ]/.test(text)?'as':'bn'
  if (/[\u0600-\u06ff]/.test(text)) return 'ur'
  if (/[\u0a00-\u0a7f]/.test(text)) return 'pa'
  if (/[\u0a80-\u0aff]/.test(text)) return 'gu'
  if (/[\u0b00-\u0b7f]/.test(text)) return 'or'
  if (/[\u0b80-\u0bff]/.test(text)) return 'ta'
  if (/[\u0c00-\u0c7f]/.test(text)) return 'te'
  if (/[\u0c80-\u0cff]/.test(text)) return 'kn'
  if (/[\u0d00-\u0d7f]/.test(text)) return 'ml'
  return /\b(?:mujhe|chahiye|chahie|poochna|puchna|kitna|molbhav|karo|karna)\b/i.test(text)?'hi':'en'
}

// Local draft preview, practice mode and a second check on private limits.
export function typedRequest(text,today) {
  let target=0,ceiling=0,date='',start='',end=''
  const limit=value=>{ ceiling=ceiling ? Math.min(ceiling,value) : value }
  const amount=value=>Number(value.replaceAll(',',''))
  function clock(hour,minute,period) {
    if (!period) return minute ? hour.padStart(2,'0')+':'+minute : ''
    if (+hour<1 || +hour>12) return ''
    const value=+hour%12+(period.toLowerCase()==='pm'?12:0)
    return String(value).padStart(2,'0')+':'+(minute||'00')
  }
  const request=text.replace(/\b(?:my |our )?(budget|desired range|target range|ceiling|hard cap|private limit|target|max(?:imum)? budget|do not exceed|highest you can go)\b\s*(?:is|of|:|=)?\s*(?:between\s*)?(?:₹|INR|Rs\.?)?\s*(\d[\d,]*\d|\d)(?:\s*(?:to|and|[-–—])\s*(?:₹|INR|Rs\.?)?\s*(\d[\d,]*\d|\d))?(?![\d\w]|[.]\d|\s*(?:to\b|[-–—]|thousand|lakh|per |each))/gi,
    (_,key,a,b)=>{
      if (b || key.toLowerCase()==='target') target=amount(a)
      if (b || key.toLowerCase()!=='target') limit(amount(b||a))
      return ' '
    })
    .replace(/\b(?:on )?(today|tomorrow|\d{4}-\d{2}-\d{2})[ ,]+(?:from\s+|between\s+)?([01]?\d|2[0-3])(?::([0-5]\d))?(?:\s*([ap]m))?\s*(?:to|and|[-–—])\s*([01]?\d|2[0-3])(?::([0-5]\d))?(?:\s*([ap]m))?(?:\s+IST)?\b/i,
      (match,day,h,m,period,h2,m2,period2)=>{
        const from=clock(h,m,period),to=clock(h2,m2,period2)
        if (!from || !to || !!period!==!!period2) return match
        date=day.toLowerCase()==='tomorrow'?new Date(Date.parse(today)+86400000).toISOString().slice(0,10):
          day.toLowerCase()==='today'?today:day
        start=from
        end=to
        return ' '
      })
    .replace(/\s+/g,' ').replace(/^[,;.\s]+|[,;.\s]+$/g,'').trim()
  return {request,target,ceiling,date,start,end}
}

export function needsBudgetReview(brief) {
  const text=[brief.request,brief.locality].join(' ')
  return /\b(?:budget|ceiling|hard cap|private limit|target price|desired range|highest you can go|do not exceed)\b.{0,40}\d|(?:बजट|बजेट|بجٹ).{0,40}\p{N}|₹\s*\d|\b(?:INR|Rs\.?)\s*\d|\d\s*(?:INR|rupees|Rs\b|रुपये)/iu.test(text)
}

export function requestBrief(fields,goal,benchmark=0) {
  const {request,locality='',date='',start='',end='',persona='balanced'}=fields
  const ceiling=goal==='availability'?0:Number(fields.ceiling||0)
  const fallback=Math.round(benchmark*0.9)
  const target=goal==='bargain'?Number(fields.target||(ceiling?Math.min(fallback,ceiling):fallback)):0
  const brief={request,goal,locality,date,start,end,persona,target,ceiling}
  if (fields.requestLanguage) brief.requestLanguage=fields.requestLanguage
  return brief
}
