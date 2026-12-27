// Interpret common typed instructions locally. Voice and explicit AI review
// provide richer structured fields, kept separately from the editable text.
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
  return /\b(?:budget|ceiling|hard cap|private limit|target price|desired range|highest you can go|do not exceed)\b.{0,40}\d|(?:बजट|बजेट|بجٹ).{0,40}\p{N}|₹\s*\d|\b(?:INR|Rs\.?)\s*\d/iu.test(text)
}

export function requestBrief(fields,goal,benchmark=0) {
  const {request,locality='',date='',start='',end='',persona='balanced'}=fields
  const ceiling=goal==='availability'?0:Number(fields.ceiling||0)
  const fallback=Math.round(benchmark*0.9)
  const target=goal==='bargain'?Number(fields.target||(ceiling?Math.min(fallback,ceiling):fallback)):0
  return {request,goal,locality,date,start,end,persona,target,ceiling}
}
