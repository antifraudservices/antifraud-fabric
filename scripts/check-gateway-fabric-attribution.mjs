#!/usr/bin/env node
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

const nameShape = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u
const mspShape = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/u
const fingerprintShape = /^[a-f0-9]{64}$/u
const deployedNetworks = new Set(['test-network', 'network'])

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
  const results = expectedDeployments.map(deployment => {
    const entry = inventory.get(deployment)
    if (!entry) return {deployment, status: 'missing-deployment'}
    if (entry.network !== network) return {deployment, status: 'wrong-network'}
    if (entry.ledgerEnabled !== true) return {deployment, status: 'ledger-disabled'}
    if (typeof entry.mspId !== 'string' || !mspShape.test(entry.mspId)
      || typeof entry.certificateFingerprintSha256 !== 'string'
      || !fingerprintShape.test(entry.certificateFingerprintSha256)) return {deployment, status: 'missing-enrollment'}
    if (entry.certificateCurrent !== true) return {deployment, status: 'certificate-not-current'}
    const result = {deployment, status: 'candidate'}
    const group = certificates.get(entry.certificateFingerprintSha256) ?? []
    group.push(result)
    certificates.set(entry.certificateFingerprintSha256, group)
    return result
  })
  const sharedCertificates = [...certificates.values()].filter(group => group.length > 1).map(group => {
    for (const result of group) result.status = 'shared-certificate'
    return group.map(({deployment}) => deployment)
  })
  return {network, status: results.every(({status}) => status === 'candidate') ? 'distinct' : 'not-distinct',
    deployments: results, sharedCertificates}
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
