// Flow contract: resolve the planned regional identity channel from verified jurisdiction, then compare live peer membership and committed definition coordinates. A global or neighbouring channel cannot satisfy the plan, and missing or mismatched evidence cannot return a match. For a supplied write receipt, compare the exact current organization and the same transaction in regional history without returning either payload.
// An approved MSP set must match the selected channel's committed application configuration. A peer's local membership list alone cannot satisfy this check.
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

const transactionId = 'a'.repeat(64)
const currentRecord = {orgId: 'organization:synthetic', vc: {id: 'urn:synthetic-credential'},
  meta: {audit: {txId: transactionId, status: 'active'}}}
const receipt = {transactionId, organization: currentRecord}

function writeFixture({channels = ['identity-cn'], record = currentRecord,
  history = [{txId: transactionId, isDelete: false, value: currentRecord}]} = {}) {
  const peer = fixture(channels)
  return {calls: peer.calls, async runPeer(args) {
    if (args[0] !== 'chaincode') return peer.runPeer(args)
    peer.calls.push(args)
    const command = JSON.parse(args[args.indexOf('-c') + 1])
    assert.equal(args[args.indexOf('-C') + 1], 'identity-cn')
    assert.equal(args[args.indexOf('-n') + 1], 'organization-sc')
    assert.equal(command.Args[1], currentRecord.orgId)
    if (command.Args[0] === 'GetOrganization') return JSON.stringify(record)
    assert.equal(command.Args[0], 'GetOrganizationHistory')
    return JSON.stringify(history)
  }}
}

const checkWrite = (peer, expectedReceipt = receipt, expectedDefinitions = expected) => readback.checkOrganizationIdentityPeer({
  jurisdiction: 'CN', network: 'test-network', requestId, expected: expectedDefinitions, receipt: expectedReceipt,
}, peer.runPeer)

test('verifies the submitted transaction and exact current organization in the derived regional channel', async () => {
  const peer = writeFixture()
  const checked = await checkWrite(peer)
  assert.equal(checked.status, 'matches')
  assert.deepEqual(checked.write, {status: 'verified', transactionId})
  assert.equal(peer.calls.length, 5)
  assert.ok(!JSON.stringify(checked).includes('urn:synthetic-credential'))
})

test('distinguishes stale, deleted, different or missing organization writes from peer membership', async () => {
  for (const changed of [
    {record: {...currentRecord, vc: {id: 'different'}}},
    {history: []},
    {history: [{txId: 'b'.repeat(64), isDelete: false, value: currentRecord}]},
    {history: [{txId: transactionId, isDelete: true, value: currentRecord}]},
    {history: [{txId: transactionId, isDelete: false, value: {...currentRecord, vc: {id: 'different'}}}]},
    {history: [{txId: transactionId, isDelete: false, value: currentRecord},
      {txId: transactionId, isDelete: false, value: currentRecord}]},
  ]) {
    const checked = await checkWrite(writeFixture(changed))
    assert.equal(checked.status, 'write-differs')
    assert.equal(checked.write.status, 'not-verified')
  }
  const notMember = writeFixture({channels: ['identity-global', 'identity-apac']})
  assert.equal((await checkWrite(notMember)).status, 'channel-not-joined')
  assert.equal(notMember.calls.length, 1)
})

test('rejects an inconsistent receipt before querying the selected peer', async () => {
  const peer = writeFixture()
  await assert.rejects(checkWrite(peer, {...receipt, transactionId: 'b'.repeat(64)}), /receipt/i)
  await assert.rejects(checkWrite(peer, receipt, [{name:'unrelated-sc', sequence:1, version:'1.0'}]), /organization-sc/i)
  assert.equal(peer.calls.length, 0)
})

test('withholds verification when the organization changes during the history query', async () => {
  const peer = writeFixture()
  let historyRead = false
  const runPeer = async args => {
    const query = args.includes('-c') ? JSON.parse(args.at(-1)).Args[0] : undefined
    if (query === 'GetOrganizationHistory') historyRead = true
    if (query === 'GetOrganization' && historyRead) return JSON.stringify({...currentRecord, vc: {id: 'new-credential'}})
    return peer.runPeer(args)
  }
  const checked = await checkWrite({runPeer})
  assert.equal(checked.status, 'write-differs')
  assert.equal(checked.write.status, 'not-verified')
})

test('checks the committed application MSP set for the selected regional channel', async () => {
  const peer = fixture(['identity-cn', 'identity-apac'])
  let observed = ['ApprovedChinaOrgMSP', 'ApprovedObserverMSP']
  let channel = 'identity-cn'
  const runPeer = async args => {
    if (args[0] !== 'chaincode') return peer.runPeer(args)
    peer.calls.push(args)
    assert.deepEqual(args, ['chaincode', 'query', '-C', 'identity-cn', '-n', 'cscc', '-c',
      '{"Args":["GetConfigBlock","identity-cn"]}', '--hex'])
    return '0a01\n'
  }
  const decode = async bytes => {
    assert.deepEqual(bytes, Buffer.from('0a01', 'hex'))
    return {header: {number: '12'}, data: {data: [{payload: {
      header: {channel_header: {channel_id: channel, type: 1}},
      data: {config: {sequence: '3', channel_group: {groups: {Application: {groups:
        Object.fromEntries(observed.map((name, index) => [`organization${index}`, {values: {MSP: {
          value: {config: {name, root_certs: ['synthetic-cert-not-for-output']}},
        }}}])),
      }}}}},
    }}]}}
  }
  const members = ['ApprovedObserverMSP', 'ApprovedChinaOrgMSP']
  const run = expectedMembers => readback.checkOrganizationIdentityPeer({
    jurisdiction: 'CN', network: 'test-network', requestId, expected, expectedMembers,
  }, runPeer, decode)
  const result = await run(members)
  assert.equal(result.status, 'matches')
  assert.deepEqual(result.applicationMembership, {configBlock: '12', configSequence: '3',
    missing: [], unexpected: []})
  assert.ok(!JSON.stringify(result).includes('synthetic-cert-not-for-output'))
  observed = ['ApprovedChinaOrgMSP', 'OtherRegionalMSP']
  const mismatch = await run(members)
  assert.equal(mismatch.status, 'members-differ')
  assert.deepEqual(mismatch.applicationMembership, {configBlock: '12', configSequence: '3',
    missing: ['ApprovedObserverMSP'], unexpected: ['OtherRegionalMSP']})
  const count = peer.calls.length
  await assert.rejects(run(['ApprovedChinaOrgMSP', 'ApprovedChinaOrgMSP']), /approved MSP/u)
  assert.equal(peer.calls.length, count)
  channel = 'identity-apac'
  await assert.rejects(run(members), /configuration readback/u)
})
