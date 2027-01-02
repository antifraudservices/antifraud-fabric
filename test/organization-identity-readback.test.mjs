// Flow contract: resolve the planned regional identity channel from verified jurisdiction, then compare live peer membership and committed definition coordinates. A global or neighbouring channel cannot satisfy the plan, and missing or mismatched evidence cannot return a match. For a supplied write receipt, compare the exact current organization and the same transaction in regional history without returning either payload. Require validation on the exact peer block before accepting the write.
// An independently approved Gateway certificate and MSP must identify the creator of the exact committed transaction. The MSP must be approved on the selected deployment channel.
// Deployed acceptance requires independent network, membership, receipt and submitter evidence. A foreign genesis block prevents transaction proof, even when the channel name and memberships coincide.
// An approved MSP set must match the selected channel's committed application configuration. A peer's local membership list alone cannot satisfy this check.
// An additional country must be named in the private approval for the exact regional channel.
// A supplied signing key receipt requires independent commits for the active key and its organization binding on the same regional peer.
import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash, X509Certificate} from 'node:crypto'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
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

const envelope = (txId, channel = 'identity-cn', type = 3) => ({
  payload: {header: {channel_header: {channel_id: channel, tx_id: txId, type}}},
})
const committedBlock = {
  header: {number:'18'},
  data: {data:[envelope('b'.repeat(64)), envelope(transactionId)]},
  metadata: {metadata:['', '', Buffer.from([11, 0]).toString('base64')]},
}

function writeFixture({channels = ['identity-cn'], record = currentRecord,
  history = [{txId: transactionId, isDelete: false, value: currentRecord}], block = committedBlock} = {}) {
  const peer = fixture(channels)
  return {calls: peer.calls, async decode(bytes) {
    assert.deepEqual(bytes, Buffer.from('0a01', 'hex'))
    return block
  }, async runPeer(args) {
    if (args[0] !== 'chaincode') return peer.runPeer(args)
    peer.calls.push(args)
    const command = JSON.parse(args[args.indexOf('-c') + 1])
    assert.equal(args[args.indexOf('-C') + 1], 'identity-cn')
    const chaincode = args[args.indexOf('-n') + 1]
    if (chaincode === 'qscc') {
      assert.deepEqual(command.Args, ['GetBlockByTxID', 'identity-cn', transactionId])
      assert.equal(args.at(-1), '--hex')
      return '0a01\n'
    }
    assert.equal(chaincode, 'organization-sc')
    assert.equal(command.Args[1], currentRecord.orgId)
    if (command.Args[0] === 'GetOrganization') return JSON.stringify(record)
    assert.equal(command.Args[0], 'GetOrganizationHistory')
    return JSON.stringify(history)
  }}
}

const checkWrite = (peer, expectedReceipt = receipt, expectedDefinitions = expected) => readback.checkOrganizationIdentityPeer({
  jurisdiction: 'CN', network: 'test-network', requestId, expected: expectedDefinitions, receipt: expectedReceipt,
}, peer.runPeer, peer.decode)

test('verifies the submitted transaction and exact current organization in the derived regional channel', async () => {
  const peer = writeFixture()
  const checked = await checkWrite(peer)
  assert.equal(checked.status, 'matches')
  assert.deepEqual(checked.write, {status: 'verified', transactionId, blockNumber: '18', validationCode: 0})
  assert.equal(peer.calls.length, 6)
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

test('withholds a matching history when transaction validation failed or belongs to another block', async () => {
  const invalid = structuredClone(committedBlock)
  invalid.metadata.metadata[2] = Buffer.from([0, 11]).toString('base64')
  const rejected = await checkWrite(writeFixture({block: invalid}))
  assert.equal(rejected.status, 'write-differs')
  assert.deepEqual(rejected.write, {status: 'not-verified', transactionId, blockNumber:'18', validationCode:11})
  for (const data of [
    [envelope('b'.repeat(64)), envelope(transactionId, 'identity-apac')],
    [envelope('b'.repeat(64)), envelope(transactionId, 'identity-cn', 1)],
    [envelope(transactionId), envelope(transactionId)],
    [envelope('b'.repeat(64)), envelope('c'.repeat(64))],
  ]) {
    await assert.rejects(checkWrite(writeFixture({block: {...committedBlock, data: {data}}})), /transaction block/u)
  }
  const truncated = structuredClone(committedBlock)
  truncated.metadata.metadata[2] = 'AA=='
  await assert.rejects(checkWrite(writeFixture({block: truncated})), /transaction block/u)
})

test('verifies the committing identity against the approved Gateway, not another client in its MSP', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'organization-submitter-'))
  t.after(() => rmSync(directory, {recursive: true, force: true}))
  const certificate = name => execFileSync('openssl', ['req', '-x509', '-newkey', 'ec',
    '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', join(directory, name + '.key'),
    '-subj', '/CN=' + name, '-days', '1'], {stdio: ['ignore', 'pipe', 'ignore']})
  const enrolled = certificate('synthetic-gateway')
  const operator = certificate('synthetic-operator')
  const approvedSubmitter = {
    mspId: 'ChinaMemberMSP',
    certificateFingerprintSha256: new X509Certificate(enrolled).fingerprint256.replaceAll(':', '').toLowerCase(),
  }
  const read = (creator, submitter = approvedSubmitter, expectedReceipt = receipt) => {
    const block = structuredClone(committedBlock)
    block.data.data[1].payload.header.signature_header = {creator}
    const peer = writeFixture({block})
    return readback.checkOrganizationIdentityPeer({jurisdiction:'CN', network:'test-network', requestId,
      expected, receipt:expectedReceipt, expectedSubmitter:submitter}, peer.runPeer, peer.decode)
  }
  const creator = {mspid: approvedSubmitter.mspId, id_bytes: enrolled.toString('base64')}
  const verified = await read(creator)
  assert.equal(verified.status, 'matches')
  assert.equal(verified.write.submitter, 'matches')
  assert.ok(!JSON.stringify(verified).includes(creator.id_bytes))
  assert.ok(!JSON.stringify(verified).includes(approvedSubmitter.certificateFingerprintSha256))
  const genesis = Buffer.from('0a03', 'hex')
  const channelBinding = {channel: 'identity-cn', genesisSha256: createHash('sha256').update(genesis).digest('hex')}
  const deployed = async (sequenceAfterWrite = '3', membersAfterWrite = [approvedSubmitter.mspId], configBlock = '12', genesisReadback = genesis) => {
    const block = structuredClone(committedBlock)
    block.data.data[1].payload.header.signature_header = {creator}
    const peer = writeFixture({block})
    let configurationReads = 0
    const output = await readback.checkOrganizationIdentityPeer({
      jurisdiction:'CN', network:'test-network', requestId, expected, receipt, deployed: true,
      expectedSubmitter: approvedSubmitter, expectedMembers: [approvedSubmitter.mspId], expectedChannelBinding: channelBinding,
    }, async args => {
      if (args[0] === 'chaincode' && args.includes('qscc') && args[args.indexOf('-c') + 1].includes('GetBlockByNumber')) {
        assert.deepEqual(args, ['chaincode', 'query', '-C', 'identity-cn', '-n', 'qscc', '-c',
          '{"Args":["GetBlockByNumber","identity-cn","0"]}', '--hex'])
        return genesisReadback.toString('hex')
      }
      if (!genesisReadback.equals(genesis)) assert.equal(args[0], 'channel', 'A foreign genesis must stop peer reads.')
      if (args[0] === 'chaincode' && args.includes('cscc')) {
        assert.equal(args[args.indexOf('-C') + 1], 'identity-cn')
        configurationReads++
        return '0a02'
      }
      return peer.runPeer(args)
    }, bytes => {
      if (!bytes.equals(Buffer.from('0a02', 'hex'))) return peer.decode(bytes)
      const names = configurationReads === 1 ? [approvedSubmitter.mspId] : membersAfterWrite
      const groups = Object.fromEntries(names.map(name => [name, {values: {MSP: {value: {config: {name}}}}}]))
      return {header: {number: configBlock}, data: {data: [{payload: {
        header: {channel_header: {channel_id: 'identity-cn', type: 1}},
        data: {config: {sequence: configurationReads === 1 ? '3' : sequenceAfterWrite,
          channel_group: {groups: {Application: {groups}}}}},
      }}]}}
    })
    assert.equal(configurationReads, genesisReadback.equals(genesis) ? 2 : 0)
    return output
  }
  const accepted = await deployed()
  assert.equal(accepted.status, 'matches')
  assert.equal(accepted.proof, 'deployed')
  assert.equal(accepted.write.submitter, 'matches')
  assert.equal(accepted.genesisSha256, channelBinding.genesisSha256)
  const otherNetwork = await deployed('3', undefined, '12', Buffer.from('0a04', 'hex'))
  assert.equal(otherNetwork.status, 'network-differs')
  assert.equal(otherNetwork.write, undefined)
  for (const changed of [await deployed('4'), await deployed('3', ['OtherRegionalMSP']), await deployed('3', undefined, '19')]) {
    assert.equal(changed.status, 'configuration-changed')
    assert.equal(changed.proof, 'deployed')
  }
  for (const foreign of [{...creator, id_bytes: operator.toString('base64')}, {...creator, mspid: 'AnotherMSP'}]) {
    const mismatch = await read(foreign)
    assert.equal(mismatch.status, 'write-differs')
    assert.equal(mismatch.write.submitter, 'differs')
  }
  await assert.rejects(read({...creator, id_bytes:'bm90LWEtaWRlbnRpdHk='}), /transaction creator/u)
  await assert.rejects(read(creator, {...approvedSubmitter, certificateFingerprintSha256:'malformed'}), /approved Gateway submitter/u)
  await assert.rejects(readback.checkOrganizationIdentityPeer({jurisdiction:'CN', network:'test-network', requestId,
    expected, expectedSubmitter:approvedSubmitter}, async () => assert.fail('Unexpected peer query')), /receipt/u)
})

test('deployed acceptance requires the approved genesis, membership, receipt and submitter before any peer read', async t => {
  const definitions = {jurisdiction: 'CN', network: 'test-network', requestId, expected, deployed: true}
  const expectedSubmitter = {mspId: 'ChinaMemberMSP', certificateFingerprintSha256: 'b'.repeat(64)}
  for (const partial of [{}, {receipt}, {receipt, expectedSubmitter}, {receipt, expectedMembers: ['ChinaMemberMSP']}, {receipt, expectedSubmitter, expectedMembers: ['ChinaMemberMSP']}]) {
    await assert.rejects(readback.checkOrganizationIdentityPeer({...definitions, ...partial},
      () => assert.fail('Incomplete deployed proof reached the peer')), /deployed proof requires/iu)
  }
  const directory = mkdtempSync(join(tmpdir(), 'organization-deployed-proof-'))
  t.after(() => rmSync(directory, {recursive: true, force: true}))
  const definitionsPath = join(directory, 'definitions.json')
  writeFileSync(definitionsPath, JSON.stringify(expected))
  const cli = spawnSync(process.execPath, ['scripts/check-organization-identity-peer.mjs', '--deployed',
    'test-network', 'CN', requestId, definitionsPath], {encoding: 'utf8'})
  assert.equal(cli.status, 2)
  assert.match(cli.stderr, /Deployed proof requires/u)
  assert.equal(cli.stdout, '')
})

test('deployed proof rejects a submitter outside the approved application membership before any peer read', async () => {
  const input = {
    jurisdiction: 'CN', network: 'test-network', requestId, expected, receipt, deployed: true,
    expectedChannelBinding: {channel: 'identity-cn', genesisSha256: 'a'.repeat(64)},
    expectedMembers: ['ChinaMemberMSP'],
    expectedSubmitter: {mspId: 'AnotherRegionMSP', certificateFingerprintSha256: 'b'.repeat(64)},
  }
  await assert.rejects(readback.checkOrganizationIdentityPeer(input,
    () => assert.fail('An out-of-region submitter must not reach the peer.')), /submitter.*approved.*membership/iu)
})

test('deployed proof routes a country outside the planning examples only under its exact private approval', async () => {
  const input = {jurisdiction: 'PH', network: 'test-network', requestId, expected, receipt, deployed: true,
    expectedMembers: ['ApprovedRegionalMSP'],
    expectedSubmitter: {mspId: 'ApprovedRegionalMSP', certificateFingerprintSha256: 'b'.repeat(64)},
  }
  const binding = {country: 'PH', channel: 'identity-apac', genesisSha256: 'a'.repeat(64)}
  const peer = fixture(['identity-global', 'identity-na'])
  const read = (expectedChannelBinding, jurisdiction = input.jurisdiction) => readback.checkOrganizationIdentityPeer({
    ...input, jurisdiction, expectedChannelBinding,
  }, peer.runPeer)
  const approved = await read(binding)
  assert.equal(approved.channel, 'identity-apac')
  assert.equal(approved.status, 'channel-not-joined')
  assert.deepEqual(peer.calls, [['channel', 'list']])
  for (const invalid of [
    {...binding, country: undefined}, {...binding, country: 'JP'}, {...binding, channel: 'identity-cn'},
    {...binding, channel: 'identity-global'},
  ]) await assert.rejects(read(invalid), /jurisdiction|binding/i)
  await assert.rejects(read({...binding, country: 'CN'}, 'CN'), /jurisdiction|binding/i)
  await assert.rejects(read({...binding, country: 'JP', channel: 'identity-eu'}, 'JP'), /jurisdiction|binding/i)
  assert.deepEqual(peer.calls, [['channel', 'list']])
})

test('rejects an inconsistent receipt before querying the selected peer', async () => {
  const peer = writeFixture()
  await assert.rejects(checkWrite(peer, {...receipt, transactionId: 'b'.repeat(64)}), /receipt/i)
  await assert.rejects(checkWrite(peer, receipt, [{name:'unrelated-sc', sequence:1, version:'1.0'}]), /organization-sc/i)
  assert.equal(peer.calls.length, 0)
})

test('withholds verification when the organization changes during block readback', async () => {
  const peer = writeFixture()
  let blockRead = false
  const runPeer = async args => {
    const query = args.includes('-c') ? JSON.parse(args[args.indexOf('-c') + 1]).Args[0] : undefined
    if (query === 'GetBlockByTxID') blockRead = true
    if (query === 'GetOrganization' && blockRead) return JSON.stringify({...currentRecord, vc: {id: 'new-credential'}})
    return peer.runPeer(args)
  }
  const checked = await checkWrite({runPeer, decode: peer.decode})
  assert.equal(blockRead, true)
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

test('verifies the organization signing key and its DID binding against independent regional writes', async () => {
  const keyTransaction = 'c'.repeat(64)
  const bindingTransaction = 'd'.repeat(64)
  const key = {keyId: 'test-thumbprint', orgId: currentRecord.orgId, thumbprint: 'test-thumbprint',
    purpose: 'organization-signing', use: 'sig', status:'active', meta: {audit: {txId: keyTransaction}}}
  const did = 'did:web:synthetic.example'
  const binding = {bindingId: 'test-binding', subjectType:'organization', subjectId:currentRecord.orgId,
    parentOrgId:currentRecord.orgId, keyId:key.keyId, status:'active', relationship:'organization-signing',
    meta:{audit:{txId:bindingTransaction}, attributes:{did, verificationMethodId:did + '#synthetic-key'}}}
  const definitions = [...expected, {name:'cryptographickey-sc',sequence:1,version:'1.0'},
    {name:'subjectkeybinding-sc',sequence:1,version:'1.0'}]
  const signingKey = {key: {transactionId:keyTransaction, record:key}, binding: {transactionId:bindingTransaction, record:binding}}
  async function verify({readBinding = binding, proof = signingKey, approvedDefinitions = definitions, validationCode = 0} = {}) {
    let keyReads = 0
    let bindingReads = 0
    let block
    const organization = writeFixture()
    const result = await checkWrite({
      runPeer(args) {
        if (args[0] === 'lifecycle') return JSON.stringify({chaincode_definitions: definitions})
        if (args[0] !== 'chaincode') return organization.runPeer(args)
        const chaincode = args[args.indexOf('-n') + 1]
        const [method, ...ids] = JSON.parse(args[args.indexOf('-c') + 1]).Args
        assert.equal(args[args.indexOf('-C') + 1], 'identity-cn')
        if (chaincode === 'cryptographickey-sc') {
          keyReads++
          assert.deepEqual(ids,[key.keyId])
          assert.ok(['GetKey', 'GetKeyHistory'].includes(method))
          return JSON.stringify(method === 'GetKey' ? key : [{txId:keyTransaction, isDelete:false, value:key}])
        }
        if (chaincode === 'subjectkeybinding-sc') {
          bindingReads++
          assert.deepEqual(ids,[binding.bindingId])
          assert.ok(['ReadSubjectKeyBinding', 'GetSubjectKeyBindingHistory'].includes(method))
          return JSON.stringify(method === 'ReadSubjectKeyBinding' ? readBinding
            : [{txId:bindingTransaction, isDelete:false, value:binding}])
        }
        if (chaincode === 'qscc' && [keyTransaction, bindingTransaction].includes(ids[1])) {
          const isKey = ids[1] === keyTransaction
          block = {header:{number:isKey ? '19' : '20'}, data:{data:[envelope(ids[1])]},
            metadata:{metadata:['', '', Buffer.from([isKey ? 0 : validationCode]).toString('base64')]}}
          return '0a02'
        }
        return organization.runPeer(args)
      },
      decode: bytes => bytes.equals(Buffer.from('0a02', 'hex')) ? block : organization.decode(bytes),
    }, {...receipt, signingKey:proof}, approvedDefinitions)
    return {result, keyReads, bindingReads}
  }

  const {result, keyReads, bindingReads} = await verify()
  assert.equal(result.status, 'matches')
  assert.deepEqual(result.signingKey, {
    key:{status:'verified', transactionId:keyTransaction, blockNumber:'19', validationCode:0},
    binding:{status:'verified', transactionId:bindingTransaction, blockNumber:'20', validationCode:0},
  })
  assert.equal(keyReads, 3)
  assert.equal(bindingReads, 3)
  assert.ok(!JSON.stringify(result).includes(did))
  assert.equal((await verify({readBinding:{...binding, status:'revoked'}})).result.status, 'write-differs')
  assert.equal((await verify({validationCode:11})).result.status, 'write-differs')
  await assert.rejects(verify({approvedDefinitions:expected}), /approved signing key definitions/u)
  await assert.rejects(verify({proof:{...signingKey, binding:{...signingKey.binding, record:{...binding, subjectId:'other'}}}}),
    /Invalid organization signing key receipt/u)
})
