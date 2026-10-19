// Flow contract: identity-global stores only the authorized workforce evidence anchor and derived target kinds; birth date evidence, encrypted claims, attachment bytes, keys and private identity data remain outside Fabric.
const assert = require('node:assert/strict')
const test = require('node:test')
const IdentityEvidenceContract = require('../lib/identity-contract.cjs')

function context(channel = 'identity-global') {
  const state = new Map()
  return {state, stub: {getChannelID: () => channel, getState: async key => state.get(key) ?? Buffer.alloc(0), putState: async (key, value) => state.set(key, value)}}
}

const anchor = Object.freeze({
  evidenceId: 'identity-evidence:001', subjectReference: 'person:opaque:001',
  employerOrganizationReference: 'organization:employer', employeeReference: 'employee:reviewer',
  groupAuthorizationReference: 'authorization:evidence', targetKinds: ['predicate'], status: 'recorded',
  employerProofReference: 'proof:employer:identity-evidence:001', recordedAt: '2027-01-15T08:00:00.000Z',
})

test('round-trips only the minimized identity anchor on identity-global', async () => {
  const ctx = context()
  const contract = new IdentityEvidenceContract()
  assert.deepEqual(await contract.CreateIdentityEvidenceAnchor(ctx, anchor.evidenceId, JSON.stringify(anchor)), anchor)
  assert.deepEqual(await contract.ReadIdentityEvidenceAnchor(ctx, anchor.evidenceId), anchor)
})

test('rejects confidential values, non-identity channels and duplicate anchors', async () => {
  const contract = new IdentityEvidenceContract()
  await assert.rejects(contract.CreateIdentityEvidenceAnchor(context(), anchor.evidenceId, JSON.stringify({...anchor, birthDate: '2000-01-01'})), /not ledger-safe/u)
  await assert.rejects(contract.CreateIdentityEvidenceAnchor(context('qualification-education-na'), anchor.evidenceId, JSON.stringify(anchor)), /identity-global/u)
  const ctx = context()
  await contract.CreateIdentityEvidenceAnchor(ctx, anchor.evidenceId, JSON.stringify(anchor))
  await assert.rejects(contract.CreateIdentityEvidenceAnchor(ctx, anchor.evidenceId, JSON.stringify(anchor)), /already exists/u)
})
