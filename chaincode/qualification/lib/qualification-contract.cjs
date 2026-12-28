const {Contract} = require('fabric-contract-api')

const CHANNEL = /^qualification-education-(eu|na)$/u
const CREATE_STATUS = new Set(['pending-issuer-confirmation', 'awaiting-issuer-onboarding'])
const DECISION_STATUS = new Set(['confirmed', 'rejected', 'revoked'])
const REQUIRED = [
  'evidenceId', 'subjectReference', 'employerOrganizationReference',
  'issuerOrganizationReference', 'qualificationReference', 'documentCid',
  'status', 'employerProofReference', 'recordedAt', 'updatedAt',
]
const FORBIDDEN = new Set([
  'attachment', 'attachments', 'bytes', 'content', 'documentbytes',
  'encryptedclaims', 'jwe', 'privatekey', 'rawclaims', 'seed',
])

function parseObject(serialized, label) {
  let value
  try { value = JSON.parse(serialized) } catch { throw new TypeError(`${label} must be valid JSON.`) }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object.`)
  return value
}

function assertLedgerSafe(value) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) return value.forEach(assertLedgerSafe)
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN.has(key.toLowerCase().replace(/[^a-z]/gu, ''))) {
      throw new TypeError(`${key} is not ledger-safe.`)
    }
    assertLedgerSafe(child)
  }
}

function requireChannel(ctx) {
  if (!CHANNEL.test(ctx.stub.getChannelID())) throw new Error('Qualification anchors require a qualification-education channel.')
}

function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} is required.`)
  return value
}

function key(ctx, evidenceId) {
  return `qualification-anchor\u0000${requireText(evidenceId, 'evidenceId')}`
}

async function read(ctx, evidenceId) {
  const bytes = await ctx.stub.getState(key(ctx, evidenceId))
  if (!bytes?.length) throw new Error(`Qualification anchor ${evidenceId} does not exist.`)
  return JSON.parse(bytes.toString('utf8'))
}

class QualificationEvidenceContract extends Contract {
  async CreateQualificationAnchor(ctx, evidenceId, serializedAnchor) {
    requireChannel(ctx)
    const stateKey = key(ctx, evidenceId)
    if ((await ctx.stub.getState(stateKey))?.length) throw new Error(`Qualification anchor ${evidenceId} already exists.`)
    const anchor = parseObject(serializedAnchor, 'anchor')
    assertLedgerSafe(anchor)
    for (const field of REQUIRED) requireText(anchor[field], `anchor.${field}`)
    if (anchor.evidenceId !== evidenceId) throw new Error('Anchor evidenceId does not match the transaction key.')
    if (!CREATE_STATUS.has(anchor.status)) throw new Error('Invalid initial qualification evidence status.')
    const canonical = Object.fromEntries(REQUIRED.map(field => [field, anchor[field]]))
    await ctx.stub.putState(stateKey, Buffer.from(JSON.stringify(canonical)))
    return canonical
  }

  async ReadQualificationAnchor(ctx, evidenceId) {
    requireChannel(ctx)
    return read(ctx, evidenceId)
  }

  async UpdateQualificationAnchor(ctx, evidenceId, serializedUpdate) {
    requireChannel(ctx)
    const current = await read(ctx, evidenceId)
    const update = parseObject(serializedUpdate, 'update')
    assertLedgerSafe(update)
    requireText(update.status, 'update.status')
    requireText(update.updatedAt, 'update.updatedAt')
    requireText(update.issuerProofReference, 'update.issuerProofReference')
    const initialDecision = CREATE_STATUS.has(current.status) && DECISION_STATUS.has(update.status)
    const confirmedRevocation = current.status === 'confirmed' && update.status === 'revoked'
    if (!initialDecision && !confirmedRevocation) {
      throw new Error(`Unsupported qualification evidence transition ${current.status} -> ${update.status}.`)
    }
    const updated = {
      ...current,
      status: update.status,
      issuerProofReference: update.issuerProofReference,
      updatedAt: update.updatedAt,
    }
    await ctx.stub.putState(key(ctx, evidenceId), Buffer.from(JSON.stringify(updated)))
    return updated
  }
}

module.exports = QualificationEvidenceContract
