#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, promisify } from 'node:util'
import { renderOrganizationIdentityPlan } from './render-organization-identity-plan.mjs'

const exec = promisify(execFile)
const channelName = /^[a-z][a-z0-9.-]*$/u
const organizationChaincode = 'organization-sc'
const keyChaincode = 'cryptographickey-sc'
const bindingChaincode = 'subjectkeybinding-sc'
const transactionReference = /^[a-f0-9]{64}$/u
const organizationReference = /^[^\s\p{Cc}]{1,256}$/u
const definitionName = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u
const configIndex = /^(?:0|[1-9][0-9]{0,19})$/u
const transactionFilterIndex = 2
const endorserTransactionType = 3
const validTransactionCode = 0
const mspId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/u

async function readPeer(args) {
  const { stdout } = await exec('peer', args, {
    timeout: 20_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, FABRIC_LOGGING_SPEC: 'error' },
  })
  return stdout
}

async function decodePeerBlock(bytes) {
  const decoded = exec('configtxlator', ['proto_decode', '--type', 'common.Block'], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 })
  decoded.child.stdin.on('error', () => {})
  decoded.child.stdin.end(bytes)
  return JSON.parse((await decoded).stdout)
}

function mspSet(values, error) {
  if (!Array.isArray(values) || !values.length || values.some(value => typeof value !== 'string' || !mspId.test(value))
    || new Set(values).size !== values.length) throw new TypeError(error)
  return new Set(values)
}

async function readPeerBlockBytes(runPeer, channel, chaincode, args, error) {
  const raw = (await runPeer(['chaincode', 'query', '-C', channel, '-n', chaincode,
    '-c', JSON.stringify({Args: args}), '--hex'])).trim()
  if (!raw || raw.length % 2 || !/^[0-9a-f]+$/iu.test(raw)) throw new TypeError(error)
  return Buffer.from(raw, 'hex')
}

async function queryPeerBlock(runPeer, decodeBlock, channel, chaincode, args, error) {
  return decodeBlock(await readPeerBlockBytes(runPeer, channel, chaincode, args, error))
}

async function readApplicationMembership(runPeer, decodeBlock, channel, approved) {
  const error = 'Invalid committed application configuration readback'
  const decoded = await queryPeerBlock(runPeer, decodeBlock, channel, 'cscc', ['GetConfigBlock', channel], error)
  const envelopes = decoded?.data?.data
  if (!Array.isArray(envelopes) || envelopes.length !== 1) throw new TypeError(error)
  const payload = envelopes[0]?.payload
  const header = payload?.header?.channel_header
  const config = payload?.data?.config
  const groups = config?.channel_group?.groups?.Application?.groups
  const configBlock = decoded?.header?.number
  const configSequence = config?.sequence
  if (header?.channel_id !== channel || header.type !== 1 || !groups || typeof groups !== 'object' || Array.isArray(groups)
    || typeof configBlock !== 'string' || !configIndex.test(configBlock)
    || typeof configSequence !== 'string' || !configIndex.test(configSequence)) {
    throw new TypeError(error)
  }
  const observed = mspSet(Object.values(groups).map(group => group?.values?.MSP?.value?.config?.name), error)
  return { configBlock, configSequence, missing: [...approved].filter(name => !observed.has(name)).sort(),
    unexpected: [...observed].filter(name => !approved.has(name)).sort() }
}

function definitionMap(rows, message) {
  if (!Array.isArray(rows)) throw new TypeError(message)
  const map = new Map()
  for (const row of rows) {
    if (!row || typeof row.name !== 'string' || !definitionName.test(row.name) || map.has(row.name)
      || !Number.isSafeInteger(row.sequence) || row.sequence < 1 || typeof row.version !== 'string'
      || !row.version || row.version.trim() !== row.version) {
      throw new TypeError(message)
    }
    const { name, sequence, version } = row
    map.set(name, { name, sequence, version })
  }
  return map
}

function joinedChannels(stdout) {
  const [header, ...channels] = stdout.trim().split(/\r?\n/u).map(line => line.trim())
  if (header !== 'Channels peers has joined:' || channels.some(channel => !channelName.test(channel))) {
    throw new TypeError('Invalid peer channel membership readback')
  }
  return channels
}

function validateReceipt(receipt) {
  const { transactionId, organization } = receipt ?? {}
  if (typeof transactionId !== 'string' || !transactionReference.test(transactionId)
    || typeof organization?.orgId !== 'string' || !organizationReference.test(organization.orgId)
    || !organization.vc || typeof organization.vc !== 'object' || Array.isArray(organization.vc)
    || organization.meta?.audit?.txId !== transactionId) throw new TypeError('Invalid organization write receipt')
  const write = { transactionId, organization }
  if (receipt.signingKey !== undefined) {
    write.signingKey = validateSigningKeyReceipt(receipt.signingKey, organization.orgId, transactionId)
  }
  return structuredClone(write)
}

function validateSigningKeyReceipt(proof, organizationId, organizationTransaction) {
  const { key, binding } = proof ?? {}
  const keyRecord = key?.record
  const bindingRecord = binding?.record
  const { did, verificationMethodId } = bindingRecord?.meta?.attributes ?? {}
  const writes = [key, binding]
  if (writes.some(write => typeof write?.transactionId !== 'string' || !transactionReference.test(write.transactionId)
    || write.record?.meta?.audit?.txId !== write.transactionId || write.record.status !== 'active')
    || new Set([organizationTransaction, key.transactionId, binding.transactionId]).size !== 3
    || keyRecord.orgId !== organizationId || keyRecord.use !== 'sig' || keyRecord.purpose !== 'organization-signing'
    || typeof keyRecord.keyId !== 'string' || !organizationReference.test(keyRecord.keyId)
    || keyRecord.thumbprint !== keyRecord.keyId
    || typeof bindingRecord.bindingId !== 'string' || !organizationReference.test(bindingRecord.bindingId)
    || bindingRecord.subjectType !== 'organization' || bindingRecord.subjectId !== organizationId
    || bindingRecord.parentOrgId !== organizationId || bindingRecord.keyId !== keyRecord.keyId
    || bindingRecord.relationship !== keyRecord.purpose
    || typeof did !== 'string' || !did.startsWith('did:web:') || !organizationReference.test(did)
    || typeof verificationMethodId !== 'string' || !verificationMethodId.startsWith(did + '#')
    || verificationMethodId.length === did.length + 1 || !organizationReference.test(verificationMethodId)) {
    throw new TypeError('Invalid organization signing key receipt')
  }
  return { key, binding }
}

function validateSubmitter(value, expectedWrite) {
  if (!expectedWrite) throw new TypeError('An organization write receipt is required to verify its submitter')
  const { mspId: approvedMsp, certificateFingerprintSha256 } = value ?? {}
  if (typeof approvedMsp !== 'string' || !mspId.test(approvedMsp)
    || typeof certificateFingerprintSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(certificateFingerprintSha256)) {
    throw new TypeError('Invalid approved Gateway submitter')
  }
  return { mspId: approvedMsp, certificateFingerprintSha256 }
}

function compareSubmitter(creator, approved) {
  const error = 'Invalid committed transaction creator'
  const { mspid: creatorMsp, id_bytes: encoded } = creator ?? {}
  if (typeof creatorMsp !== 'string' || !mspId.test(creatorMsp) || typeof encoded !== 'string' || !encoded) {
    throw new TypeError(error)
  }
  const identity = Buffer.from(encoded, 'base64')
  if (identity.toString('base64') !== encoded) throw new TypeError(error)
  let certificate
  try {
    certificate = new X509Certificate(identity)
  } catch {
    throw new TypeError(error)
  }
  const fingerprint = certificate.fingerprint256.replaceAll(':', '').toLowerCase()
  return creatorMsp === approved.mspId && fingerprint === approved.certificateFingerprintSha256 ? 'matches' : 'differs'
}

async function readTransactionCommit(runPeer, decodeBlock, channel, transactionId, approvedSubmitter) {
  const error = 'Invalid committed transaction block readback'
  const block = await queryPeerBlock(runPeer, decodeBlock, channel, 'qscc',
    ['GetBlockByTxID', channel, transactionId], error)
  const blockNumber = block?.header?.number
  const envelopes = block?.data?.data
  const filter = block?.metadata?.metadata?.[transactionFilterIndex]
  if (typeof blockNumber !== 'string' || !configIndex.test(blockNumber) || !Array.isArray(envelopes)
    || !envelopes.length || typeof filter !== 'string') throw new TypeError(error)
  const validationCodes = Buffer.from(filter, 'base64')
  if (validationCodes.length !== envelopes.length || validationCodes.toString('base64') !== filter) throw new TypeError(error)
  const headers = envelopes.map(envelope => envelope?.payload?.header?.channel_header)
  if (headers.some(header => header?.channel_id !== channel)) throw new TypeError(error)
  const transactionIndex = headers.findIndex(header => header.tx_id === transactionId)
  if (transactionIndex === -1 || headers[transactionIndex].type !== endorserTransactionType
    || headers.findLastIndex(header => header.tx_id === transactionId) !== transactionIndex) throw new TypeError(error)
  const commit = { blockNumber, validationCode: validationCodes[transactionIndex] }
  if (!approvedSubmitter) return commit
  const creator = envelopes[transactionIndex]?.payload?.header?.signature_header?.creator
  return { ...commit, submitter: compareSubmitter(creator, approvedSubmitter) }
}

async function readAssetWrite(runPeer, decodeBlock, channel, approvedSubmitter, {
  transactionId, record, id, chaincode, readMethod, historyMethod,
}) {
  const query = async method => JSON.parse(await runPeer(['chaincode', 'query', '-C', channel,
    '-n', chaincode, '-c', JSON.stringify({ Args: [method, id] })]))
  const current = await query(readMethod)
  const history = await query(historyMethod)
  if (!current || typeof current !== 'object' || Array.isArray(current) || !Array.isArray(history)) {
    throw new TypeError('Invalid organization peer readback')
  }
  const matches = history.filter(entry => entry?.txId === transactionId)
  if (!isDeepStrictEqual(current, record) || matches.length !== 1
    || matches[0].isDelete !== false || !isDeepStrictEqual(matches[0].value, record)) {
    return { status: 'not-verified', transactionId }
  }
  const commit = await readTransactionCommit(runPeer, decodeBlock, channel, transactionId, approvedSubmitter)
  const verified = commit.validationCode === validTransactionCode && (!approvedSubmitter || commit.submitter === 'matches')
    && isDeepStrictEqual(await query(readMethod), record)
  return { status: verified ? 'verified' : 'not-verified', transactionId, ...commit }
}

async function readSigningKeyWrites(runPeer, decodeBlock, channel, approvedSubmitter, { key, binding }) {
  return {
    key: await readAssetWrite(runPeer, decodeBlock, channel, approvedSubmitter, {
      ...key, id: key.record.keyId, chaincode: keyChaincode, readMethod: 'GetKey', historyMethod: 'GetKeyHistory',
    }),
    binding: await readAssetWrite(runPeer, decodeBlock, channel, approvedSubmitter, {
      ...binding, id: binding.record.bindingId, chaincode: bindingChaincode,
      readMethod: 'ReadSubjectKeyBinding', historyMethod: 'GetSubjectKeyBindingHistory',
    }),
  }
}

const deployedProofRequirements = 'Deployed proof requires an approved genesis binding, membership, a write receipt and an approved Gateway submitter.'

/** Read peer membership, definitions and optionally the approved application MSPs and exact write. */
export async function checkOrganizationIdentityPeer({
  jurisdiction, network, requestId, expected, receipt, expectedMembers, expectedSubmitter, expectedChannelBinding, deployed = false,
}, runPeer = readPeer, decodeBlock = decodePeerBlock) {
  const plan = await renderOrganizationIdentityPlan({ jurisdiction, network, requestId,
    approvedCountryBinding: deployed ? expectedChannelBinding : undefined,
  })
  const message = 'Invalid expected organization identity chaincode definitions'
  const wanted = definitionMap(expected, message)
  if (!wanted.size) throw new TypeError(message)
  const approved = expectedMembers === undefined ? undefined : mspSet(expectedMembers, 'Invalid approved MSP membership set')
  const expectedWrite = receipt === undefined ? undefined : validateReceipt(receipt)
  const approvedSubmitter = expectedSubmitter === undefined ? undefined : validateSubmitter(expectedSubmitter, expectedWrite)
  if (deployed && (!approved || !expectedWrite || !approvedSubmitter || expectedChannelBinding === undefined)) {
    throw new TypeError(deployedProofRequirements)
  }
  if (deployed && !approved.has(approvedSubmitter.mspId)) {
    throw new TypeError('The Gateway submitter must belong to the approved application membership.')
  }
  const genesisSha256 = expectedChannelBinding?.genesisSha256
  if (expectedChannelBinding !== undefined && (expectedChannelBinding?.channel !== plan.channel
    || typeof genesisSha256 !== 'string' || !transactionReference.test(genesisSha256))) {
    throw new TypeError('Invalid approved channel genesis binding.')
  }
  if (expectedWrite && !wanted.has(organizationChaincode)) {
    throw new TypeError('An approved organization-sc definition is required to verify the write')
  }
  const expectedSigningKey = expectedWrite?.signingKey
  if (expectedSigningKey && (!wanted.has(keyChaincode) || !wanted.has(bindingChaincode))) {
    throw new TypeError('Both approved signing key definitions are required to verify their writes')
  }
  const selected = { requestId: plan.requestId, network: plan.network, jurisdiction: plan.jurisdiction,
    channel: plan.channel, membership: plan.membership, ...(deployed && { proof: 'deployed' }) }
  const joined = joinedChannels(await runPeer(['channel', 'list']))
  if (!joined.includes(plan.channel)) {
    return { ...selected, status: 'channel-not-joined', definitions: [] }
  }
  if (genesisSha256) {
    const genesis = await readPeerBlockBytes(runPeer, plan.channel, 'qscc', ['GetBlockByNumber', plan.channel, '0'],
      'Invalid channel genesis block readback')
    if (createHash('sha256').update(genesis).digest('hex') !== genesisSha256) {
      return { ...selected, status: 'network-differs', definitions: [] }
    }
  }
  const context = { ...selected, ...(genesisSha256 && { genesisSha256 }) }
  const stdout = await runPeer(['lifecycle', 'chaincode', 'querycommitted', '-C', plan.channel, '--output', 'json'])
  const observed = definitionMap(JSON.parse(stdout)?.chaincode_definitions, 'Invalid peer committed definitions readback')
  const definitions = Array.from(wanted.values(), definition => ({
    expected: definition, observed: observed.get(definition.name) ?? null,
  }))
  const matches = definitions.every(item => item.observed?.version === item.expected.version
    && item.observed.sequence === item.expected.sequence)
  if (!matches) return { ...context, status: 'definitions-differ', definitions }
  const applicationMembership = approved && await readApplicationMembership(runPeer, decodeBlock, plan.channel, approved)
  const configured = { ...context, definitions, ...(applicationMembership && { applicationMembership }) }
  if (applicationMembership?.missing.length || applicationMembership?.unexpected.length) {
    return { ...configured, status: 'members-differ' }
  }
  if (!expectedWrite) return { ...configured, status: 'matches' }
  const write = await readAssetWrite(runPeer, decodeBlock, plan.channel, approvedSubmitter, {
    transactionId: expectedWrite.transactionId, record: expectedWrite.organization, id: expectedWrite.organization.orgId,
    chaincode: organizationChaincode, readMethod: 'GetOrganization', historyMethod: 'GetOrganizationHistory',
  })
  if (write.status !== 'verified') return { ...configured, status: 'write-differs', write }
  const signingKey = expectedSigningKey
    && await readSigningKeyWrites(runPeer, decodeBlock, plan.channel, approvedSubmitter, expectedSigningKey)
  const writes = [write, ...Object.values(signingKey ?? {})]
  const readback = { ...configured, write, ...(signingKey && { signingKey }) }
  if (writes.some(result => result.status !== 'verified')) return { ...readback, status: 'write-differs' }
  if (deployed) {
    const currentMembership = await readApplicationMembership(runPeer, decodeBlock, plan.channel, approved)
    if (!isDeepStrictEqual(currentMembership, applicationMembership)
      || writes.some(result => BigInt(result.blockNumber) <= BigInt(currentMembership.configBlock))) {
      return { ...readback, status: 'configuration-changed' }
    }
  }
  return { ...readback, status: 'matches' }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const deployed = args[0] === '--deployed'
  const [network, jurisdiction, requestId, definitionsFile, ...options] = deployed ? args.slice(1) : args
  try {
    if (!definitionsFile || options.length % 2) throw new Error('Supply definitions and optional --channel-binding, --members, --receipt and --submitter files.')
    const files = new Map()
    for (let index = 0; index < options.length; index += 2) {
      const flag = options[index]
      const file = options[index + 1]
      if (!['--channel-binding', '--members', '--receipt', '--submitter'].includes(flag) || !file || files.has(flag)) throw new Error('Invalid readback option.')
      files.set(flag, file)
    }
    if (deployed && files.size !== 4) {
      console.error(deployedProofRequirements)
      process.exitCode = 2
    } else {
      const read = async name => files.has(name) ? JSON.parse(await readFile(files.get(name), 'utf8')) : undefined
      const expected = JSON.parse(await readFile(definitionsFile, 'utf8'))
      const receipt = await read('--receipt')
      const expectedMembers = await read('--members')
      const expectedSubmitter = await read('--submitter')
      const expectedChannelBinding = await read('--channel-binding')
      const result = await checkOrganizationIdentityPeer({
        network, jurisdiction, requestId, expected, receipt, expectedMembers, expectedSubmitter, expectedChannelBinding, deployed,
      })
      process.stdout.write(JSON.stringify(result, null, 2) + '\n')
      if (result.status !== 'matches') process.exitCode = 1
    }
  } catch {
    console.error('Peer readback could not be verified. Check the inputs, current peer context and read authority.')
    process.exitCode = 2
  }
}
