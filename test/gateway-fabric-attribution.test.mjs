// Flow contract: require an observable enrollment for each intended Test Network deployment.
// Refuse indistinguishable transaction creators even when two independent deployments
// advertise different MSPs or hold different certificates on the same key. A nonready target, a foreign target or a missing certificate
// cannot pass. Report no certificate fingerprints or MSP values.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {checkGatewayFabricAttribution, readGatewaySignerEvidence} from '../scripts/check-gateway-fabric-attribution.mjs'

const expectedDeployments = ['professional', 'human-index', 'animal-index']
const observed = (deployment, fingerprint, mspId = 'AuthorizedMSP', key = fingerprint) => ({
  deployment, mspId, certificateFingerprintSha256: fingerprint.repeat(64),
  signingPublicKeyFingerprintSha256: key.repeat(64), signingKeyMatchesCertificate: true,
  network: 'test-network', ledgerEnabled: true, certificateCurrent: true,
})
const fingerprintGroups = [
  observed('professional', 'a'),
  observed('human-index', 'b'),
  observed('animal-index', 'c'),
]

test('requires an active and distinct enrollment for every intended deployment', () => {
  const report = checkGatewayFabricAttribution({network: 'test-network', expectedDeployments, deployments: fingerprintGroups})
  assert.deepEqual(report, {network: 'test-network', status: 'distinct', deployments: expectedDeployments.map(deployment => ({
    deployment, status: 'candidate',
  })), sharedCertificates: [], sharedSigningKeys: []})
  assert.doesNotMatch(JSON.stringify(report), /AuthorizedMSP|a{64}/u)
})

test('reports reused certificates, absent deployments and disabled or stale enrollments', () => {
  const report = checkGatewayFabricAttribution({network: 'test-network',
    expectedDeployments: [...expectedDeployments, 'personal-index', 'other-index'], deployments: [
      observed('professional', 'a'),
      observed('human-index', 'a', 'AlternateMSP'),
      {...observed('animal-index', 'c'), ledgerEnabled: false},
      {...observed('other-index', 'd'), certificateCurrent: false},
    ]})
  assert.equal(report.status, 'not-distinct')
  assert.deepEqual(report.sharedCertificates, [['professional', 'human-index']])
  assert.deepEqual(report.deployments.map(({status}) => status),
    ['shared-certificate', 'shared-certificate', 'ledger-disabled', 'missing-deployment', 'certificate-not-current'])
})

test('rejects an unapproved target and distinguishes wrong network from missing credentials', () => {
  assert.throws(() => checkGatewayFabricAttribution({network: 'test-network', expectedDeployments,
    deployments: [...fingerprintGroups, observed('foreign', 'd')]}), /unexpected deployment/u)
  assert.throws(() => checkGatewayFabricAttribution({network: 'test-network', expectedDeployments,
    deployments: [...fingerprintGroups, fingerprintGroups[0]]}), /duplicate deployment/u)
  const report = checkGatewayFabricAttribution({network: 'test-network', expectedDeployments, deployments: [
    {...fingerprintGroups[0], network: 'demo'},
    {...fingerprintGroups[1], certificateFingerprintSha256: undefined},
    fingerprintGroups[2],
  ]})
  assert.deepEqual(report.deployments.map(({status}) => status), ['wrong-network', 'missing-enrollment', 'candidate'])
})

test('refuses distinct certificates issued on the same signing key and unverified key bindings', () => {
  const report = checkGatewayFabricAttribution({network: 'test-network', expectedDeployments, deployments: [
    observed('professional', 'a', 'AuthorizedMSP', 'd'),
    observed('human-index', 'b', 'AlternateMSP', 'd'),
    {...observed('animal-index', 'c'), signingKeyMatchesCertificate: false},
  ]})
  assert.equal(report.status, 'not-distinct')
  assert.deepEqual(report.sharedCertificates, [])
  assert.deepEqual(report.sharedSigningKeys, [['professional', 'human-index']])
  assert.deepEqual(report.deployments.map(({status}) => status), ['shared-signing-key', 'shared-signing-key', 'signing-key-unverified'])
  assert.doesNotMatch(JSON.stringify(report), /AuthorizedMSP|AlternateMSP|d{64}/u)
})

test('does not qualify an older inventory with certificate evidence alone', () => {
  const report = checkGatewayFabricAttribution({network: 'test-network', expectedDeployments, deployments: [
    {...fingerprintGroups[0], signingPublicKeyFingerprintSha256: undefined},
    fingerprintGroups[1], fingerprintGroups[2],
  ]})
  assert.equal(report.status, 'not-distinct')
  assert.equal(report.deployments[0].status, 'signing-key-unverified')
})

test('derives the same public-key fingerprint from two certificates for the same real key', t => {
  const fixture = mkdtempSync(join(tmpdir(), 'fabric-gateway-signers-'))
  t.after(() => rmSync(fixture, {recursive: true, force: true}))
  function run(args) {execFileSync('openssl', args, {cwd: fixture, stdio: 'ignore'})}
  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'workload.pem'])
  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'other.pem'])
  for (const serial of ['1', '2']) {
    run(['req', '-new', '-x509', '-key', 'workload.pem', '-subj', '/CN=synthetic-workload',
      '-set_serial', serial, '-days', '1', '-out', 'certificate-' + serial + '.pem'])
  }
  const [one,two] = ['1','2'].map(serial =>
    readGatewaySignerEvidence(readFileSync(join(fixture, 'certificate-' + serial + '.pem')),
      readFileSync(join(fixture, 'workload.pem'))))
  assert.equal(one.certificateCurrent, true)
  assert.equal(one.signingKeyMatchesCertificate, true)
  assert.notEqual(one.certificateFingerprintSha256, two.certificateFingerprintSha256)
  assert.equal(one.signingPublicKeyFingerprintSha256, two.signingPublicKeyFingerprintSha256)
  assert.equal(readGatewaySignerEvidence(readFileSync(join(fixture, 'certificate-1.pem')),
    readFileSync(join(fixture, 'other.pem'))).signingKeyMatchesCertificate, false)
})
