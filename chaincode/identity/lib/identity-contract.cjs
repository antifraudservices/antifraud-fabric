const {Contract} = require('fabric-contract-api')

const REQUIRED = [
  'evidenceId', 'subjectReference', 'employerOrganizationReference', 'employeeReference',
  'groupAuthorizationReference', 'targetKinds', 'status', 'employerProofReference', 'recordedAt',
]
const TARGET_KINDS = new Set(['subject', 'claim', 'relationship', 'predicate'])
const FORBIDDEN = new Set(['attachment', 'attachments', 'birthdate', 'bytes', 'content', 'document', 'encryptedclaims', 'jwe', 'privatekey', 'rawclaims', 'seed'])

function parseObject(serialized) {
  let value
  try { value = JSON.parse(serialized) } catch { throw new TypeError('Anchor must be valid JSON.') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Anchor must be an object.')
  return value
}
function assertSafe(value) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) return value.forEach(assertSafe)
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN.has(key.toLowerCase().replace(/[^a-z]/gu, ''))) throw new TypeError(`${key} is not ledger-safe.`)
    assertSafe(child)
  }
}
function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} is required.`)
  return value
}
function requireChannel(ctx) {
  if (ctx.stub.getChannelID() !== 'identity-global') throw new Error('Identity evidence anchors require identity-global.')
}
function key(evidenceId) { return `identity-evidence-anchor\u0000${requireText(evidenceId, 'evidenceId')}` }

class IdentityEvidenceContract extends Contract {
  async CreateIdentityEvidenceAnchor(ctx, evidenceId, serializedAnchor) {
    requireChannel(ctx)
    const stateKey = key(evidenceId)
    if ((await ctx.stub.getState(stateKey))?.length) throw new Error(`Identity evidence anchor ${evidenceId} already exists.`)
    const anchor = parseObject(serializedAnchor)
    assertSafe(anchor)
    for (const field of REQUIRED.filter(field => field !== 'targetKinds')) requireText(anchor[field], `anchor.${field}`)
    if (anchor.evidenceId !== evidenceId) throw new Error('Anchor evidenceId does not match the transaction key.')
    if (anchor.status !== 'recorded') throw new Error('Identity evidence status must be recorded.')
    if (!Array.isArray(anchor.targetKinds) || anchor.targetKinds.length === 0 || anchor.targetKinds.some(kind => !TARGET_KINDS.has(kind))) {
      throw new Error('Identity evidence targetKinds are invalid.')
    }
    const canonical = Object.fromEntries(REQUIRED.map(field => [field, anchor[field]]))
    await ctx.stub.putState(stateKey, Buffer.from(JSON.stringify(canonical)))
    return canonical
  }

  async ReadIdentityEvidenceAnchor(ctx, evidenceId) {
    requireChannel(ctx)
    const bytes = await ctx.stub.getState(key(evidenceId))
    if (!bytes?.length) throw new Error(`Identity evidence anchor ${evidenceId} does not exist.`)
    return JSON.parse(bytes.toString('utf8'))
  }
}
module.exports = IdentityEvidenceContract
