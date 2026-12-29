// Flow contract: verified organization jurisdiction selects the same proposed identity channel in both network environments; China mainland has independent membership and the result authorizes no deployment.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as catalog from '../scripts/render-organization-identity-plan.mjs'

const requestId = 'urn:uuid:00000000-0000-4000-8000-000000000001'
const cases = new Map([
  ['CA-BC', 'identity-na'], ['ES', 'identity-eu'], ['CR', 'identity-latam'], ['CO', 'identity-latam'],
  ['JP', 'identity-apac'], ['VN', 'identity-apac'], ['AU', 'identity-apac'], ['CN', 'identity-cn'],
  ['IN', 'identity-wsa'], ['AE', 'identity-wsa'], ['KE', 'identity-africa'],
])
const render = (jurisdiction, network = 'test-network') =>
  catalog.renderOrganizationIdentityPlan({jurisdiction, network, requestId})

test('plans equivalent jurisdiction routing in separate target networks', async () => {
  for (const [jurisdiction, channel] of cases) {
    const [testPlan, productionPlan] = await Promise.all([render(jurisdiction), render(jurisdiction, 'network')])
    assert.equal(testPlan.channel, channel, jurisdiction)
    assert.equal(testPlan.mode, 'plan-only')
    assert.equal(testPlan.rootMutationBoundary, 'external-governed-reconciler')
    assert.equal(testPlan.network, 'test-network')
    assert.deepEqual(productionPlan, {...testPlan, network: 'network'})
  }
})

test('isolates China and rejects unspecified jurisdiction or environment', async () => {
  const [cn, apac] = await Promise.all([render('CN'), render('JP')])
  assert.equal(cn.membership, 'separate-approval')
  assert.notEqual(cn.membership, apac.membership)
  for (const jurisdiction of ['ZZ', 'HK', 'identity-global', 'CA-']) {
    await assert.rejects(render(jurisdiction), /jurisdiction/i)
  }
  await assert.rejects(render('CN', 'demo'), /network/i)
})
