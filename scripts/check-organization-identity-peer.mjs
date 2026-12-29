#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, promisify } from 'node:util'
import { renderOrganizationIdentityPlan } from './render-organization-identity-plan.mjs'

const exec = promisify(execFile)
const channelName = /^[a-z][a-z0-9.-]*$/u
const organizationChaincode = 'organization-sc'
const transactionReference = /^[a-f0-9]{64}$/u
const organizationReference = /^[^\s\p{Cc}]{1,256}$/u
const definitionName = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u

async function readPeer(args) {
  const { stdout } = await exec('peer', args, {
    timeout: 20_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, FABRIC_LOGGING_SPEC: 'error' },
  })
  return stdout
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
  return structuredClone({ transactionId, organization })
}

async function readOrganizationWrite(runPeer, channel, { transactionId, organization }) {
  const query = async method => JSON.parse(await runPeer(['chaincode', 'query', '-C', channel,
    '-n', organizationChaincode, '-c', JSON.stringify({ Args: [method, organization.orgId] })]))
  const current = await query('GetOrganization')
  const history = await query('GetOrganizationHistory')
  if (!current || typeof current !== 'object' || Array.isArray(current) || !Array.isArray(history)) {
    throw new TypeError('Invalid organization peer readback')
  }
  const matches = history.filter(entry => entry?.txId === transactionId)
  const verified = isDeepStrictEqual(current, organization) && matches.length === 1
    && matches[0].isDelete === false && isDeepStrictEqual(matches[0].value, organization)
    && isDeepStrictEqual(await query('GetOrganization'), organization)
  return { status: verified ? 'verified' : 'not-verified', transactionId }
}

/** Read membership, committed definitions and optionally one exact write through an enrolled peer. */
export async function checkOrganizationIdentityPeer({ jurisdiction, network, requestId, expected, receipt }, runPeer = readPeer) {
  const plan = await renderOrganizationIdentityPlan({ jurisdiction, network, requestId })
  const message = 'Invalid expected organization identity chaincode definitions'
  const wanted = definitionMap(expected, message)
  if (!wanted.size) throw new TypeError(message)
  const expectedWrite = receipt === undefined ? undefined : validateReceipt(receipt)
  if (expectedWrite && !wanted.has(organizationChaincode)) {
    throw new TypeError('An approved organization-sc definition is required to verify the write')
  }
  const context = { requestId: plan.requestId, network: plan.network, jurisdiction: plan.jurisdiction,
    channel: plan.channel, membership: plan.membership }
  const joined = joinedChannels(await runPeer(['channel', 'list']))
  if (!joined.includes(plan.channel)) {
    return { ...context, status: 'channel-not-joined', definitions: [] }
  }
  const stdout = await runPeer(['lifecycle', 'chaincode', 'querycommitted', '-C', plan.channel, '--output', 'json'])
  const observed = definitionMap(JSON.parse(stdout)?.chaincode_definitions, 'Invalid peer committed definitions readback')
  const definitions = Array.from(wanted.values(), definition => ({
    expected: definition, observed: observed.get(definition.name) ?? null,
  }))
  const matches = definitions.every(item => item.observed?.version === item.expected.version
    && item.observed.sequence === item.expected.sequence)
  if (!matches) return { ...context, status: 'definitions-differ', definitions }
  if (!expectedWrite) return { ...context, status: 'matches', definitions }
  const write = await readOrganizationWrite(runPeer, plan.channel, expectedWrite)
  return { ...context, status: write.status === 'verified' ? 'matches' : 'write-differs', definitions, write }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [network, jurisdiction, requestId, definitionsFile, flag, receiptFile, ...remaining] = process.argv.slice(2)
  try {
    if (!definitionsFile || remaining.length || (flag !== undefined && (flag !== '--receipt' || !receiptFile))) {
      throw new Error('Supply network, jurisdiction, request ID, expected definitions file and optional --receipt file.')
    }
    const expected = JSON.parse(await readFile(definitionsFile, 'utf8'))
    const receipt = receiptFile ? JSON.parse(await readFile(receiptFile, 'utf8')) : undefined
    const result = await checkOrganizationIdentityPeer({ network, jurisdiction, requestId, expected, receipt })
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    if (result.status !== 'matches') process.exitCode = 1
  } catch {
    console.error('Peer readback could not be verified. Check the inputs, current peer context and read authority.')
    process.exitCode = 2
  }
}
