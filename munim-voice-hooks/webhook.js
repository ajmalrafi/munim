const {createHmac} = require('node:crypto')

// Only these two application events reach Munim. No persistent secret on Vercel.
const actions = new Set(['stop','probe','compare','readback','finish','match','ask_target','ask_best'])
module.exports = name => async (req,res) => {
  res.setHeader('Cache-Control','no-store')
  const origin = process.env.MUNIM_BACKEND
  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)) return res.status(503).end()
  const path = '/voice/'+name
  const options = {method:req.method,headers:{},redirect:'error',signal:AbortSignal.timeout(4500)}
  const probe = req.headers['x-munim-probe']
  if (req.method==='GET' && /^[a-f0-9-]{36}$/.test(probe)) {
    options.headers['x-munim-probe']=probe
  } else if (req.method==='POST') {
    const key = /^Bearer (.{32,})$/.exec(req.headers.authorization||'')?.[1]
    if (!key) return res.status(401).end()
    if (!/^application\/json\b/i.test(req.headers['content-type']||'')) return res.status(415).end()
    const body=req.body
    if (typeof body?.dial_ref!=='string' || typeof body.interaction_id!=='string' ||
        !Number.isInteger(body.revision) || (name==='record_quote' && !['opening','all_in','confirmed','void','opt_out'].includes(body.event)))
      return res.status(400).end()
    options.body=JSON.stringify(body)
    if (Buffer.byteLength(options.body)>16384) return res.status(413).end()
    // Sign each event so a retired tunnel never receives the Bearer credential.
    const time=String(Date.now())
    const signature=createHmac('sha256',key).update([time,path,options.body].join('\n')).digest('hex')
    options.headers={'Content-Type':'application/json','X-Munim-Time':time,'X-Munim-Signature':signature}
  } else return res.status(405).end()
  try {
    const response=await fetch(origin+path,options)
    if (!response.ok) return res.status(response.status===401?401:502).end()
    const {proof,action,revision,amount_inr}=await response.json()
    if (req.method==='GET' && /^[a-f0-9-]{36}$/.test(proof)) return res.json({proof})
    if (req.method==='POST' && actions.has(action) && Number.isInteger(revision) && Number.isInteger(amount_inr))
      return res.json({action,revision,amount_inr})
  } catch {}
  return res.status(502).end()
}
