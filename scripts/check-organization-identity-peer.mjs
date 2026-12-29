#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { renderOrganizationIdentityPlan } from './render-organization-identity-plan.mjs'

const exec = promisify(execFile)
const channelName = /^[a-z][a-z0-9.-]*$/u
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

/** Read membership and committed definitions using the caller's existing peer CLI context. */
export async function checkOrganizationIdentityPeer({ jurisdiction, network, requestId, expected }, runPeer = readPeer) {
  const plan = await renderOrganizationIdentityPlan({ jurisdiction, network, requestId })
  const message = 'Invalid expected organization identity chaincode definitions'
  const wanted = definitionMap(expected, message)
  if (!wanted.size) throw new TypeError(message)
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
  return { ...context, status: matches ? 'matches' : 'definitions-differ', definitions }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [network, jurisdiction, requestId, definitionsFile] = process.argv.slice(2)
  try {
    if (!definitionsFile || process.argv.length !== 6) throw new Error('Supply network, jurisdiction, request ID and expected definitions file.')
    const expected = JSON.parse(await readFile(definitionsFile, 'utf8'))
    const result = await checkOrganizationIdentityPeer({ network, jurisdiction, requestId, expected })
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    if (result.status !== 'matches') process.exitCode = 1
  } catch {
    console.error('Peer readback could not be verified. Check the inputs, current peer context and read authority.')
    process.exitCode = 2
  }
}
