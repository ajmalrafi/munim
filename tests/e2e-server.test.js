import test from 'node:test'
import assert from 'node:assert/strict'
process.env.MUNIM_ADMIN_PASSWORD=''
const {createServer}=await import('../src/server.js')

async function withServer(fn) {
  const server = createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`
  try {
    await fn(base)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

async function postJson(base, path, body = {}, token = '') {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Munim': 'browser', ...(token ? { Authorization: token } : {}) },
    body: JSON.stringify(body)
  })
  const data = await res.json()
  return { status: res.status, data }
}

test('E2E HTTP flow: /health, /config, /start, /join, /reply, /book, /decision, /delete and no call recording', async () => {
  await withServer(async (base) => {
    const health = await (await fetch(base + '/health')).json()
    assert.equal(health.ok, true)
    assert.equal(health.service, 'munim')

    const cfg = await (await fetch(base + '/config')).json()
    assert.ok(Array.isArray(cfg.models) && cfg.models.length >= 4)
    assert.deepEqual(cfg.voices.map(v => v.id), ['shubh', 'priya'])

    const tomorrow = new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10)
    const started = await postJson(base, '/start', {
      live: false,
      phone: false,
      voiceSpeaker: 'priya',
      brief: { request: '2 Split AC wet service', goal: 'bargain', persona: 'balanced', locality: 'Patna', date: tomorrow, start: '10:00', end: '13:00', target: 1500, ceiling: 2000 }
    })
    assert.equal(started.status, 200)
    const owner = started.data.owner
    assert.ok(owner)

    const s1 = await postJson(base, '/state', {}, owner)
    assert.equal(s1.data.calls.length, 3)
    assert.equal(s1.data.voiceSpeaker, 'priya')
    assert.equal(s1.data.voiceId, '')
    const badDel = await postJson(base, '/voices/delete', { id: '../bad' })
    assert.equal(badDel.status, 400)
    const vendorToken = s1.data.calls[0].token

    // Confirm call recording endpoint is removed
    const rec = await postJson(base, '/recording', { id: 0 }, owner)
    assert.equal(rec.status, 400)

    // Vendor joins and negotiates to ₹1,500
    let v = await postJson(base, '/join', { consent: true }, vendorToken)
    assert.equal(v.data.calls[0].stage, 'opening')

    v = await postJson(base, '/reply', { index: 1, text: '1800 rupay', intent: 'offer', total: 1800 }, vendorToken)
    assert.equal(v.data.calls[0].stage, 'probe')

    v = await postJson(base, '/reply', { index: 3, slot:'10:30', text: '1500 final', intent: 'firm', total: 1500 }, vendorToken)
    assert.equal(v.data.calls[0].stage, 'readback')

    v = await postJson(base, '/reply', { index: 5, text: 'हाँ', intent: 'yes', total: 0 }, vendorToken)
    assert.equal(v.data.calls[0].stage, 'quoted')
    const revision = v.data.calls[0].proof

    // Customer books and vendor accepts
    const booked = await postJson(base, '/book', { id: 0, revision }, owner)
    assert.equal(booked.data.booking.status, 'pending')
    assert.equal(booked.data.booking.date, tomorrow)
    assert.equal(booked.data.booking.slot, '10:30')

    const decided = await postJson(base, '/decision', { accept: true }, vendorToken)
    assert.equal(decided.data.booking.status, 'confirmed')

    // Clean up session
    const deleted = await postJson(base, '/delete', {}, owner)
    assert.equal(deleted.status, 200)
  })
})

test('Workspace prioritises the request, keeps voice controls in the illustrated panel and isolates the showcase', async () => {
  await withServer(async base => {
    const html=await (await fetch(base+'/')).text()
    const workspace=html.split('<section id="settings"')[0]
    const mode=workspace.match(/<select id="mode">([\s\S]*?)<\/select>/)[1]
    assert.deepEqual([...mode.matchAll(/value="([^"]+)"/g)].map(match=>match[1]),['phone','practice'])
    assert.match(mode, /value="phone" selected>Call vendors/)
    assert.doesNotMatch(html,/startAiTesting|testingBanner|AI testing|id="voiceLang"/)
    assert.doesNotMatch(workspace,/Vendor desk|Voice Agents setup/)
    assert.match(workspace,/id="status" role="status" hidden/)
    const controls=['mode','dictate','request','recipientNumbers','voiceOutput','sarvamOpts','consent','start']
    const positions=controls.map(id=>workspace.indexOf('id="'+id+'"'))
    assert.ok(positions.every((pos,i)=>pos>=0 && (!i || pos>positions[i-1])))
    const board=workspace.split('<section class="panel board">')[1].split('</section>')[0]
    for (const id of ['voiceOutput','sarvamOpts','billFile','advisorModel','subtitleLang'])
      assert.ok(board.includes('id="'+id+'"'),id)
    assert.match(workspace, /id="voiceAuto">Auto-detect/)
    assert.match(workspace, /id="pickContacts"/)
    assert.match(workspace, /class="numberEntry">\s*<textarea id="recipientNumbers"[^>]*><\/textarea>\s*<button type="button" id="addNumbers"/)
    assert.doesNotMatch(workspace, /name="(?:date|start|end|target|ceiling|persona)"/)
    assert.equal((await fetch(base+'/request.js')).status,200)
    assert.match(workspace, /<section id="sarvamJourney" dir="ltr" lang="en" translate="no"/)
    assert.match(board, /<div class="market"/)
    assert.match(board, /class="market"[\s\S]*class="panel boardControls"[\s\S]*id="voiceOutput"/)
    const styles=await (await fetch(base+'/style.css')).text()
    assert.match(styles, /@media\(max-width:760px\)\{[^@]*#brief \.board\{display:contents\}[^@]*#brief \.market\{grid-row:1;/)
    const desktop=styles.split('@media(min-width:761px){').slice(1).map(s=>s.split('@media')[0]).join('\n')
    assert.match(desktop, /#brief\{position:relative\}/)
    assert.match(desktop, /#brief>\.requestPanel\{grid-column:1;grid-row:1\}/)
    assert.match(desktop, /#brief \.board\{\s*position:absolute;grid-column:2 \/ 3;grid-row:1 \/ 2;inset:0 0 auto;\s*max-height:100%;overflow-y:auto/)
    assert.match(desktop, /#brief #sarvamOpts\{flex:none\}/)
    assert.doesNotMatch(desktop, /#brief #sarvamOpts(?:\[open\])?\{[^}]*overflow-y:auto/)
    assert.match(desktop, /#brief #dictate\{min-height:60px;/)
    assert.match(board, /class="panel submitPanel">\s*<label id="callConsent" hidden><input id="consent" type="checkbox">[^<]+<\/label>\s*<button[^>]*id="start"/)
    assert.doesNotMatch(board,/phoneSetup|phoneInfo|checkCampaign|id="hint"/)
    const app=await (await fetch(base+'/app.js')).text()
    assert.match(app,/row\.querySelector\('bdi'\)\.textContent=number/)
    assert.match(app,/remove\.onclick=\(\)=>\{[^}]*row\.remove\(\)[^}]*agree\.checked=false\s*updateDial\(\)/)
    assert.equal(workspace.match(/id="start"/g).length,1)
    assert.match(app,/desktop\.matches \? \$\('#brief \.requestPanel'\) : mobileParent/)
    assert.match(app,/parent\.append\(actions\)/)
    assert.doesNotMatch(app,/checkCampaign|phoneInfo|phoneSetup|!verified\b/)
    assert.match(app,/if \(phone && \(!chosen\.length \|\| !agree\.checked\)\)/)
    assert.match(app,/desktop\.addEventListener\('change',placeSubmit\)/)
    assert.doesNotMatch(app,/dial\.hidden\s*=/)
    assert.match(app,/const readOnly=guest && !config\.publicCalls/)
    assert.match(app,/if \(readOnly\) \{\s*dial\.disabled=true\s*dial\.textContent=phone\?'Call vendors':'Create 3 vendor rooms →'/)
    assert.doesNotMatch(workspace,/campaignWait|Next campaign in/)
    assert.doesNotMatch(styles, /\.market\s*\{[^}]*display:\s*none/)
  })
})

test('PWA assets: manifest, service worker, and icons are served with valid headers', async () => {
  await withServer(async (base) => {
    const htmlRes = await fetch(base + '/')
    const html = await htmlRes.text()
    assert.equal(htmlRes.status, 200)
    assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/)
    assert.match(html, /name="theme-color" content="#076752"/)

    const manifestRes = await fetch(base + '/manifest.webmanifest')
    assert.equal(manifestRes.status, 200)
    assert.match(manifestRes.headers.get('content-type') || '', /application\/manifest\+json/i)
    const manifest = await manifestRes.json()
    assert.equal(manifest.display, 'standalone')
    assert.equal(manifest.start_url, '/')
    assert.ok(manifest.icons.some(i => i.sizes === '192x192' && i.type === 'image/png'))
    assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'))

    const swRes = await fetch(base + '/sw.js')
    assert.equal(swRes.status, 200)
    assert.match(swRes.headers.get('content-type') || '', /text\/javascript/i)
    assert.equal(swRes.headers.get('cache-control'), 'no-cache')
    const worker=await swRes.text()
    assert.match(worker, /munim-shell-v5/)
    assert.ok(worker.includes('/microphone.svg'))
    const mic=await fetch(base+'/microphone.svg')
    assert.equal(mic.status,200)
    assert.match(mic.headers.get('content-type'),/image\/svg\+xml/)

    for (const iconPath of ['/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png']) {
      const iconRes = await fetch(base + iconPath)
      assert.equal(iconRes.status, 200, `${iconPath} should return 200`)
      assert.equal(iconRes.headers.get('content-type'), 'image/png')
      const bytes = new Uint8Array(await iconRes.arrayBuffer())
      assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47], `${iconPath} should be a valid PNG`)
    }

    const svgRes = await fetch(base + '/icon.svg')
    assert.equal(svgRes.status, 200)
    assert.match(svgRes.headers.get('content-type') || '', /image\/svg\+xml/i)
  })
})

test('only explicit vendor permission on a current quote enables anonymous leverage',async()=>{
  await withServer(async(base)=>{
    const {data:{owner}}=await postJson(base,'/start',{brief:{request:'50 chairs',goal:'bargain'}})
    const rooms=(await postJson(base,'/state',{},owner)).data.calls
    const [one,two,three]=rooms.map(c=>c.token)
    async function price(token,total,firm) {
      let s=await postJson(base,'/join',{consent:true},token)
      for (const [intent,value,text] of [[firm?'firm':'offer',total,String(total)],['yes',0,'yes']]) {
        s=await postJson(base,'/reply',{index:s.data.calls[0].turns.length,intent,total:value,text},token)
      }
      return s.data.calls[0]
    }
    const opening=await price(one,1600,true)
    const quoted=(await postJson(base,'/reply',{index:opening.turns.length,intent:'yes',total:0,text:'yes'},one)).data.calls[0]
    assert.equal(quoted.stage,'quoted')
    assert.equal(quoted.sharePrice,false)
    assert.doesNotMatch((await price(two,2200,false)).turns.at(-1).text,/1600/)
    const allow={allowed:true,revision:quoted.proof}
    assert.equal((await postJson(base,'/share-price',allow,owner)).status,400)
    assert.equal((await postJson(base,'/share-price',{...allow,revision:0},one)).status,400)
    assert.equal((await postJson(base,'/share-price',allow,one)).status,200)
    assert.match((await price(three,2250,false)).turns.at(-1).text,/1600/)
    assert.equal((await postJson(base,'/share-price',{...allow,allowed:false},one)).data.calls[0].sharePrice,false)
    await postJson(base,'/delete',{},owner)
  })
})

test('All 12 Indian locale files have 100% key parity, non-empty values, and intact placeholders', async () => {
  const {localeFiles} = await import('../public/languages.js')
  const {readFileSync} = await import('node:fs')
  assert.equal(localeFiles.length, 12)
  const dicts = localeFiles.map(f => ({
    file: f,
    data: JSON.parse(readFileSync(new URL('../public/' + f, import.meta.url), 'utf8'))
  }))
  const allKeys = new Set(dicts.flatMap(d => Object.keys(d.data)))
  for (const {file, data} of dicts) {
    assert.equal(Object.keys(data).length, allKeys.size, `${file} should have all ${allKeys.size} keys`)
    for (const [k, v] of Object.entries(data)) {
      assert.equal(typeof v, 'string', `${file} key "${k}" must be a string`)
      assert.ok(v.trim().length > 0, `${file} key "${k}" must not be empty`)
      if (k.includes('{0}')) assert.ok(v.includes('{0}'), `${file} key "${k}" lost {0} placeholder`)
    }
  }
})
