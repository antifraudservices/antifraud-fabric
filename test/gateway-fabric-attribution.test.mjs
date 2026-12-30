// Flow contract: require an observable enrollment for each intended Test Network deployment.
// Refuse indistinguishable transaction creators even when two independent deployments
// advertise different MSPs. A nonready target, a foreign target or a missing certificate
// cannot pass. Report no certificate fingerprints or MSP values.
import assert from 'node:assert/strict'
import test from 'node:test'
import {checkGatewayFabricAttribution} from '../scripts/check-gateway-fabric-attribution.mjs'

const expectedDeployments = ['professional', 'human-index', 'animal-index']
const observed = (deployment, fingerprint, mspId = 'AuthorizedMSP') => ({
  deployment, mspId, certificateFingerprintSha256: fingerprint.repeat(64),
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
  })), sharedCertificates: []})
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
