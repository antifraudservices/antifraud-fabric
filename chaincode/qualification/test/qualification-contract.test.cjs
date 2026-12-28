// Flow contract: Fabric stores and updates only the privacy-minimized qualification anchor on its server-derived channel; encrypted claims, attachment bytes, keys and browser-selected infrastructure never enter world state.
const assert = require('node:assert/strict')
const test = require('node:test')

const QualificationEvidenceContract = require('../lib/qualification-contract.cjs')

function context(channel = 'qualification-education-na') {
  const state = new Map()
  let sequence = 0
  return {
    state,
    stub: {
      getChannelID: () => channel,
      getState: async key => state.get(key) ?? Buffer.alloc(0),
      putState: async (key, value) => state.set(key, value),
      getTxID: () => `fabric-tx-${++sequence}`,
      getTxTimestamp: () => ({seconds: {toNumber: () => 1_800_000_000}}),
    },
  }
}

const anchor = Object.freeze({
  evidenceId: 'evidence:qualification:001',
  subjectReference: 'person:opaque:001',
  employerOrganizationReference: 'organization:employer',
  issuerOrganizationReference: 'organization:issuer',
  qualificationReference: 'qualification:opaque:001',
  documentCid: 'z5Wzs7vSyntheticallyOpaqueCid',
  status: 'pending-issuer-confirmation',
  employerProofReference: 'proof:employer:evidence:qualification:001',
  recordedAt: '2027-01-15T08:00:00.000Z',
  updatedAt: '2027-01-15T08:00:00.000Z',
})

test('round-trips a minimized qualification anchor and its governed confirmation and terminal revocation', async () => {
  const ctx = context()
  const contract = new QualificationEvidenceContract()
  const created = await contract.CreateQualificationAnchor(ctx, anchor.evidenceId, JSON.stringify(anchor))
  assert.deepEqual(created, anchor)
  assert.deepEqual(await contract.ReadQualificationAnchor(ctx, anchor.evidenceId), anchor)

  const updated = await contract.UpdateQualificationAnchor(ctx, anchor.evidenceId, JSON.stringify({
    status: 'confirmed',
    issuerProofReference: 'proof:issuer:evidence:qualification:001',
    updatedAt: '2027-01-15T09:00:00.000Z',
  }))
  assert.equal(updated.status, 'confirmed')
  assert.equal(updated.issuerProofReference, 'proof:issuer:evidence:qualification:001')

  const revocation = {
    status: 'revoked',
    issuerProofReference: 'proof:issuer:revoked:qualification:001',
    updatedAt: '2027-01-15T10:00:00.000Z',
  }
  const revoked = {...updated, ...revocation}
  assert.deepEqual(await contract.UpdateQualificationAnchor(ctx, anchor.evidenceId, JSON.stringify(revocation)), revoked)
  await assert.rejects(contract.UpdateQualificationAnchor(ctx, anchor.evidenceId, JSON.stringify(updated)), /transition/u)
  await assert.rejects(contract.UpdateQualificationAnchor(ctx, anchor.evidenceId, JSON.stringify(revocation)), /transition/u)
  assert.deepEqual(await contract.ReadQualificationAnchor(ctx, anchor.evidenceId), revoked)
})

test('rejects confidential material, invalid channels and unsupported transitions', async () => {
  const contract = new QualificationEvidenceContract()
  await assert.rejects(
    contract.CreateQualificationAnchor(context(), anchor.evidenceId, JSON.stringify({...anchor, encryptedClaims: 'jwe.secret'})),
    /not ledger-safe/u,
  )
  await assert.rejects(
    contract.CreateQualificationAnchor(context('identity-global'), anchor.evidenceId, JSON.stringify(anchor)),
    /qualification-education channel/u,
  )
  const ctx = context()
  await contract.CreateQualificationAnchor(ctx, anchor.evidenceId, JSON.stringify(anchor))
  await assert.rejects(
    contract.UpdateQualificationAnchor(ctx, anchor.evidenceId, JSON.stringify({
      status: 'pending-issuer-confirmation',
      issuerProofReference: 'proof:issuer:evidence:qualification:001',
      updatedAt: anchor.updatedAt,
    })),
    /transition/u,
  )
})
