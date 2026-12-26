import test from 'node:test'
import assert from 'node:assert/strict'
import {contacts,select} from '../src/sarvam/campaign.js'

test('saved contacts and manually entered recipients share selection limits',()=>{
  const cfg={numbers:['+919000000000'],caller:'+919000000001',single:true}
  const [saved]=contacts(cfg)
  assert.deepEqual(select(cfg,[saved.id]).numbers,cfg.numbers)
  assert.throws(()=>select(cfg,['missing']),/changed/)
  assert.throws(()=>select(cfg,[saved.id,{number:'9000000002'}]),/one recipient/)
  assert.throws(()=>select(cfg,[{number:cfg.caller}]),/caller number/)
  cfg.single=false
  assert.throws(()=>select(cfg,[saved.id,{number:'90000-00000'}]),/only be selected once/)
  assert.throws(()=>select(cfg,Array(6).fill(saved.id)),/five/)
  assert.deepEqual(select(cfg,[saved.id,{number:'+91 90000 00002'}]).numbers,
    ['+919000000000','+919000000002'])
})
