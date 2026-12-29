#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const catalogUrl = new URL('../governance/organization-identity-plan.json', import.meta.url)

export async function renderOrganizationIdentityPlan({ jurisdiction, network, requestId }) {
  if (network !== 'test-network' && network !== 'network') throw new TypeError('Unsupported identity plan network')
  if (typeof requestId !== 'string' || !requestId.trim()) throw new TypeError('requestId is required')
  const normalized = typeof jurisdiction === 'string' ? jurisdiction.trim().toUpperCase() : ''
  if (!/^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/u.test(normalized)) throw new TypeError('Invalid organization jurisdiction')

  const catalog = JSON.parse(await readFile(catalogUrl, 'utf8'))
  const country = normalized.slice(0, 2)
  const matches = Object.entries(catalog.zones).filter(([, zone]) => zone.jurisdictionExamples.includes(country))
  if (matches.length !== 1) throw new TypeError('Organization jurisdiction is not mapped to exactly one planning zone')
  const [zone, contract] = matches[0]

  return Object.freeze({
    specVersion: catalog.specVersion,
    requestId,
    mode: 'plan-only',
    rootMutationBoundary: catalog.rootMutationBoundary,
    network,
    jurisdiction: normalized,
    zone,
    channel: `identity-${zone}`,
    membership: contract.membership,
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [network, jurisdiction, requestId] = process.argv.slice(2)
  process.stdout.write(`${JSON.stringify(await renderOrganizationIdentityPlan({ network, jurisdiction, requestId }), null, 2)}\n`)
}
