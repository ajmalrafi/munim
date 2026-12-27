import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,copyFileSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

test('workspace discovery reads only campaigns, handles pagination and drops contact data',async t=>{
  // Import an isolated copy so a developer's .env cannot affect this fixture.
  const root=mkdtempSync(join(tmpdir(),'munim-ids-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  for (const dir of ['sarvam','quotes']) mkdirSync(join(root,'src',dir),{recursive:true})
  mkdirSync(join(root,'public'))
  for (const file of ['package.json','public/phone.js','public/request.js','src/sarvam/greetings.js','src/sarvam/campaign.js','src/sarvam/models.js','src/quotes/policy.js','src/quotes/receipt.js'])
    copyFileSync(new URL('../'+file,import.meta.url),join(root,file))
  const campaign=await import(pathToFileURL(join(root,'src/sarvam/campaign.js')))
  const env={VOICE_ORG:'org',VOICE_WORKSPACE:'ws',SARVAM_API_KEY:'dummy',VOICE_KEY:''}
  for (const [key,value] of Object.entries(env)) {
    const saved=process.env[key]
    t.after(()=>{if(saved===undefined) delete process.env[key]; else process.env[key]=saved})
    process.env[key]=value
  }
  const offsets=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(options.method,'GET')
    assert.equal(options.headers['X-API-Key'],'dummy')
    assert.equal(options.body,undefined)
    const u=new URL(url)
    assert.equal(u.hostname,'apps.sarvam.ai')
    assert.match(u.pathname,/orgs\/org\/workspaces\/ws\/campaigns$/)
    const offset=Number(u.searchParams.get('offset'))
    offsets.push(offset)
    return Response.json({items:[{name:'Test',campaign_id:'c'+offset,app_id:'a'+offset,
      status:'active',app_config:{phone_numbers:['private']}}],total:2})
  })
  const rows=await campaign.listCampaigns()
  assert.deepEqual(offsets,[0,1])
  assert.equal(rows[1].VOICE_CAMPAIGN,'c1')
  assert.equal(rows[1].VOICE_AGENT,'a1')
  assert.ok(!JSON.stringify(rows).includes('private'))
})

test('pinned version rejects stale, newer and absent revisions before any upload',async t=>{
  const prev=process.env.VOICE_AGENT_VERSION
  t.after(()=>{if(prev===undefined)delete process.env.VOICE_AGENT_VERSION;else process.env.VOICE_AGENT_VERSION=prev})
  process.env.VOICE_AGENT_VERSION='2'
  const {check}=await import('../src/sarvam/campaign.js')
  let actual
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(opts.method,'GET')
    return Response.json({campaign_id:'campaign',status:'active',app_config:{app_id:'agent',app_version:actual}})
  })
  const config={org:'org',workspace:'workspace',key:'fixture',app:'agent',campaign:'campaign'}
  for (actual of [1,3,undefined]) await assert.rejects(check(config),/version/i)
  actual=2
  assert.equal((await check(config)).version,2)
})
