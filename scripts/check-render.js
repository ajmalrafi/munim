import {createHmac,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {setting} from '../src/sarvam/models.js'

// No model, phone or campaign endpoints. Use a disposable reference and a
// signed request so the actual credential never leaves the local computer.
export async function checkRender(origin,secret) {
  assert.match(origin,/^https:\/\/[a-z0-9-]+\.onrender\.com\/?$/,'Provide your Render HTTPS service URL.')
  assert.ok(secret?.length>=32,'Set VOICE_TOOL_SECRET in the local .env file.')
  const get=(path,options={})=>fetch(new URL(path,origin),{
    redirect:'error',signal:AbortSignal.timeout(90000),...options
  })
  const health=await get('/health')
  assert.equal(health.status,200,'Render health check failed.')
  assert.deepEqual(await health.json(),{ok:true,service:'munim'})
  const assets=['/','/app.js','/style.css','/phone.js','/sw.js']
  let access='Guests have read-only access.'
  for (const path of [...assets,'/config','/campaigns']) {
    const response=await get(path)
    assert.equal(response.status,200,'Expected public home asset at '+path)
    assert.equal(response.headers.has('www-authenticate'),false)
    if (assets.includes(path)) {
      const name=path==='/'?'index.html':path.slice(1)
      const local=await readFile(new URL('../public/'+name,import.meta.url),'utf8')
      const deployed=await response.text()
      assert.ok(deployed.replaceAll('\r\n','\n')===local.replaceAll('\r\n','\n'),
        'Render serves a different '+name+'. Check the deployed commit against your local checkout.')
    }
    if (path==='/config') {
      const guest=await response.json()
      assert.equal(guest.guest,true)
      assert.deepEqual(guest.phone.contacts,[])
      if (guest.publicCalls) {
        assert.equal(guest.configured,true,'Public voice input requires SARVAM_API_KEY.')
        assert.equal(typeof guest.phone.dialingAllowed,'boolean')
        if (guest.phone.dialingAllowed) {
          assert.equal(guest.phone.historyReady,true,'Configure campaign storage before public calls.')
          assert.deepEqual(guest.phone.missing,[],'Public phone setup is incomplete.')
          access='Public voice, AI review and paid calling are enabled.'
        } else access='Public voice and AI review are enabled. Outbound calls are off.'
      } else assert.equal(guest.phone.dialingAllowed,false)
    }
  }
  for (const path of ['/signin']) {
    const response=await get(path)
    assert.equal(response.status,401,'Expected protected dashboard at '+path)
    assert.match(response.headers.get('www-authenticate')||'',/^Basic realm="Munim"/)
  }
  for (const name of ['record_quote','get_lowest_live_quote']) {
    const path='/voice/'+name
    const method='POST'
    const body=JSON.stringify({dial_ref:randomUUID(),interaction_id:'setup-check',revision:0})
    const headers={'Content-Type':'application/json'}
    const unauthenticated=await get(path,{method,body,headers})
    assert.equal(unauthenticated.status,401,'Missing authentication requirement for '+path)
    const time=String(Date.now())
    const signature=createHmac('sha256',secret).update([time,path,body].join('\n')).digest('hex')
    const response=await get(path,{method,body,headers:{...headers,'X-Munim-Time':time,'X-Munim-Signature':signature}})
    assert.equal(response.status,200,'Check VOICE_TOOL_SECRET in Render and locally for '+path)
    assert.deepEqual(await response.json(),{action:'stop',revision:0,amount_inr:0})
  }
  return access
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    console.log(await checkRender(process.argv[2]||'',setting('VOICE_TOOL_SECRET')))
    console.log('Render health, dashboard access controls and both signed callbacks passed. Verify the stored Bearer credential separately in Sarvam.')
  } catch (error) {
    console.error(error.message)
    process.exitCode=1
  }
}
