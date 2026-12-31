#!/usr/bin/env node
import {createHash, createPrivateKey, X509Certificate} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

const nameShape = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u
const mspShape = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/u
const fingerprintShape = /^[a-f0-9]{64}$/u
const deployedNetworks = new Set(['test-network', 'network'])

/** Run in the observing workload. Do not export its private key or certificate. */
export function readGatewaySignerEvidence(certificatePem, privateKeyPem, now = Date.now()) {
  const certificate = new X509Certificate(certificatePem)
  const privateKey = createPrivateKey(privateKeyPem)
  return {
    certificateFingerprintSha256: createHash('sha256').update(certificate.raw).digest('hex'),
    signingPublicKeyFingerprintSha256: createHash('sha256')
      .update(certificate.publicKey.export({format: 'der', type: 'spki'})).digest('hex'),
    certificateCurrent: certificate.validFromDate.getTime() <= now && now < certificate.validToDate.getTime(),
    signingKeyMatchesCertificate: certificate.checkPrivateKey(privateKey),
  }
}

function addToGroup(groups, fingerprint, result) {
  const members = groups.get(fingerprint) ?? []
  members.push(result)
  groups.set(fingerprint, members)
}

function findShared(groups, status) {
  return [...groups.values()].filter(group => group.length > 1).map(group => group.map(result => {
    if (result.status !== 'shared-certificate') result.status = status
    return result.deployment
  }))
}

/** Check whether candidate transaction creators are distinguishable before peer receipt verification. */
export function checkGatewayFabricAttribution({network, expectedDeployments, deployments}) {
  if (!deployedNetworks.has(network) || !Array.isArray(expectedDeployments) || !expectedDeployments.length
    || expectedDeployments.some(value => typeof value !== 'string' || !nameShape.test(value))
    || !Array.isArray(deployments)) throw new TypeError('Invalid Gateway attribution inventory.')
  const expected = new Set(expectedDeployments)
  if (expected.size !== expectedDeployments.length) throw new TypeError('Invalid duplicate deployment in the expected inventory.')
  const inventory = new Map()
  for (const entry of deployments) {
    if (!entry || !expected.has(entry.deployment)) throw new TypeError('Inventory contains an unexpected deployment.')
    if (inventory.has(entry.deployment)) throw new TypeError('Inventory contains a duplicate deployment.')
    inventory.set(entry.deployment, entry)
  }

  const certificates = new Map()
  const signingKeys = new Map()
  const results = expectedDeployments.map(deployment => {
    const entry = inventory.get(deployment)
    if (!entry) return {deployment, status: 'missing-deployment'}
    if (entry.network !== network) return {deployment, status: 'wrong-network'}
    if (entry.ledgerEnabled !== true) return {deployment, status: 'ledger-disabled'}
    if (typeof entry.mspId !== 'string' || !mspShape.test(entry.mspId)
      || typeof entry.certificateFingerprintSha256 !== 'string'
      || !fingerprintShape.test(entry.certificateFingerprintSha256)) return {deployment, status: 'missing-enrollment'}
    if (entry.certificateCurrent !== true) return {deployment, status: 'certificate-not-current'}
    const keyVerified = entry.signingKeyMatchesCertificate === true
      && typeof entry.signingPublicKeyFingerprintSha256 === 'string'
      && fingerprintShape.test(entry.signingPublicKeyFingerprintSha256)
    const result = {deployment, status: keyVerified ? 'candidate' : 'signing-key-unverified'}
    addToGroup(certificates, entry.certificateFingerprintSha256, result)
    if (keyVerified) addToGroup(signingKeys, entry.signingPublicKeyFingerprintSha256, result)
    return result
  })
  const sharedCertificates = findShared(certificates, 'shared-certificate')
  const sharedSigningKeys = findShared(signingKeys, 'shared-signing-key')
  return {network, status: results.every(({status}) => status === 'candidate') ? 'distinct' : 'not-distinct',
    deployments: results, sharedCertificates, sharedSigningKeys}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new TypeError('One private Gateway attribution inventory is required.')
    const input = JSON.parse(await readFile(process.argv[2], 'utf8'))
    const report = checkGatewayFabricAttribution(input)
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = report.status === 'distinct' ? 0 : 1
  } catch {
    console.error('Could not check the private Gateway attribution inventory.')
    process.exitCode = 2
  }
}
