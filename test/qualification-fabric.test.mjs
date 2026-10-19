// Flow contract: a domain repository publishes exact EU and North American education-qualification desired state and an immutable CCAAS runtime, while all Root Fabric mutation remains behind the external governed reconciler.
import assert from 'node:assert/strict'
import { execFile as execFileCallback } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { renderQualificationDesiredState } from '../scripts/render-qualification-desired-state.mjs'

const root = new URL('../', import.meta.url)
const execFile = promisify(execFileCallback)
const packageCcaas = fileURLToPath(new URL('../scripts/package-ccaas.sh', import.meta.url))

async function readJson(relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, root), 'utf8'))
}

test('defines only the governed EU and North American qualification channels', async () => {
  const catalog = await readJson('governance/channel-catalog.json')

  assert.equal(catalog.specVersion, 'antifraud.fabric.channel-catalog/v1')
  assert.equal(catalog.rootMutationBoundary, 'external-governed-reconciler')
  assert.deepEqual(Object.keys(catalog.channels).sort(), [
    'qualification-education-eu',
    'qualification-education-na',
  ])
  for (const [channel, contract] of Object.entries(catalog.channels)) {
    assert.equal(contract.zone, channel.endsWith('-eu') ? 'eu' : 'na')
    assert.deepEqual(contract.requiredChaincodes, [
      'artifact-sc',
      'artifactevent-sc',
      'credential-sc',
      'evidence-sc',
      'qualification-evidence-sc',
    ])
    assert.equal(contract.qualificationProfileStatus, 'pending-validation')
  }
})

test('renders a non-mutating desired-state request and rejects unknown zones', async () => {
  const desired = await renderQualificationDesiredState({
    zone: 'na',
    requestId: 'urn:uuid:00000000-0000-4000-8000-000000000001',
  })

  assert.equal(desired.specVersion, 'antifraud.fabric.channel-desired-state/v1')
  assert.equal(desired.channel, 'qualification-education-na')
  assert.equal(desired.mode, 'plan-only')
  assert.equal(desired.rootMutationBoundary, 'external-governed-reconciler')
  assert.deepEqual(desired.requiredChaincodes, [
    'artifact-sc',
    'artifactevent-sc',
    'credential-sc',
    'evidence-sc',
    'qualification-evidence-sc',
  ])
  await assert.rejects(
    renderQualificationDesiredState({ zone: 'apac', requestId: desired.requestId }),
    /unsupported qualification zone/i,
  )
})

test('keeps the Helm runtime namespace-scoped and immutable-image only', async () => {
  const [deployment, values] = await Promise.all([
    readFile(new URL('charts/qualification-ccaas/templates/deployment.yaml', root), 'utf8'),
    readFile(new URL('charts/qualification-ccaas/values.yaml', root), 'utf8'),
  ])

  assert.match(deployment, /required "image\.repository is required"/)
  assert.match(deployment, /required "image\.digest is required"/)
  assert.match(deployment, /sha256:/)
  assert.match(deployment, /CHAINCODE_ID/)
  assert.doesNotMatch(deployment, /ClusterRole|ClusterRoleBinding|Secret/)
  assert.doesNotMatch(values, /latest|https?:\/\//i)
})

test('packages an exact CCAAS connection and rejects unsafe JSON inputs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'antifraud-ccaas-'))
  const archive = join(directory, 'evidence-v2.tgz')

  try {
    await execFile(packageCcaas, [
      'evidence-v2',
      'evidence-sc:9999',
      'true',
      archive,
    ])
    const { stdout: members } = await execFile('tar', ['-tzf', archive])
    assert.deepEqual(members.trim().split('\n').sort(), ['code.tar.gz', 'metadata.json'])

    await assert.rejects(
      execFile(packageCcaas, [
        'evidence\"unsafe',
        'evidence-sc:9999',
        'true',
        join(directory, 'unsafe.tgz'),
      ]),
      /label must use Fabric-safe characters/i,
    )
  } finally {
    await rm(directory, { recursive: true })
  }
})
