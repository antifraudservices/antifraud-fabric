// Flow contract: resolve the planned regional identity channel from verified jurisdiction, then compare live peer membership and committed definition coordinates. A global or neighbouring channel cannot satisfy the plan, and missing or mismatched evidence cannot return a match.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as readback from '../scripts/check-organization-identity-peer.mjs'

const requestId = 'urn:uuid:00000000-0000-4000-8000-000000000001'
const expected = [{name:'organization-sc',sequence:3,version:'1.0'}]

function fixture(channels, definitions = expected) {
  const calls = []
  const runPeer = async args => {
    calls.push(args)
    if (args[0] === 'channel') return 'Channels peers has joined: \n' + channels.join('\n')
    return JSON.stringify({chaincode_definitions: definitions})
  }
  return {calls, runPeer}
}

const check = (jurisdiction, runPeer, definitions = expected) => readback.checkOrganizationIdentityPeer({
  jurisdiction, network:'test-network', requestId, expected:definitions,
}, runPeer)

test('checks only the approved country zone and exact committed chaincode coordinates', async () => {
  const f = fixture(['identity-global', 'identity-cn', 'identity-apac'])
  const result = await check('CN',f.runPeer)
  assert.equal(result.channel,'identity-cn')
  assert.equal(result.membership,'separate-approval')
  assert.equal(result.status,'matches')
  assert.deepEqual(result.definitions,expected.map(item=>({expected:item,observed:item})))
  assert.deepEqual(f.calls,[['channel','list'],['lifecycle','chaincode','querycommitted','-C','identity-cn','--output','json']])
})

test('does not query chaincode for a missing channel or accept the global plane in its place', async () => {
  const f = fixture(['identity-global','identity-apac'])
  const result = await check('IN',f.runPeer)
  assert.equal(result.channel,'identity-wsa')
  assert.equal(result.status,'channel-not-joined')
  assert.deepEqual(result.definitions,[])
  assert.deepEqual(f.calls,[['channel','list']])
})

test('reports missing and mismatched definitions for a joined channel', async () => {
  const f = fixture(['identity-na'],[{name:'organization-sc',sequence:2,version:'1.0'}])
  const wanted = [...expected,{name:'employee-sc',sequence:1,version:'1.0'}]
  const result = await check('ca-bc',f.runPeer,wanted)
  assert.equal(result.status,'definitions-differ')
  assert.deepEqual(result.definitions,[
    {expected:wanted[0],observed:{name:'organization-sc',sequence:2,version:'1.0'}},
    {expected:wanted[1],observed:null},
  ])
})

test('rejects malformed or ambiguous data before returning a positive result', async () => {
  const f = fixture(['identity-eu'])
  await assert.rejects(check('ZZ',f.runPeer),/jurisdiction/i)
  await assert.rejects(check('ES',f.runPeer,[]),/expected/i)
  await assert.rejects(check('ES',f.runPeer,[...expected,...expected]),/expected/i)
  assert.equal(f.calls.length,0)
  await assert.rejects(check('ES',async()=> 'readback failed'),/membership/i)
  const duplicate = fixture(['identity-eu'],[...expected,...expected])
  await assert.rejects(check('ES',duplicate.runPeer),/committed definitions/i)
  await assert.rejects(check('ES',async args=>args[0]==='channel'?'Channels peers has joined: \nidentity-eu':'{}'),/committed definitions/i)
})
