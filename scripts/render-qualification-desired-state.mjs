#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const catalogPath = fileURLToPath(new URL('../governance/channel-catalog.json', import.meta.url))

export async function renderQualificationDesiredState({ zone, requestId }) {
  if (!requestId?.trim()) throw new TypeError('requestId is required')
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'))
  const channel = `qualification-education-${zone}`
  const contract = catalog.channels[channel]
  if (!contract) throw new TypeError(`Unsupported qualification zone: ${zone}`)

  return Object.freeze({
    specVersion: 'antifraud.fabric.channel-desired-state/v1',
    requestId,
    mode: 'plan-only',
    rootMutationBoundary: catalog.rootMutationBoundary,
    channel,
    zone: contract.zone,
    domain: contract.domain,
    requiredChaincodes: contract.requiredChaincodes,
    qualificationProfileStatus: contract.qualificationProfileStatus,
  })
}

async function main() {
  const [zone, requestId] = process.argv.slice(2)
  if (!zone || !requestId) {
    throw new TypeError('Usage: render-qualification-desired-state.mjs <eu|na> <request-id>')
  }
  process.stdout.write(`${JSON.stringify(await renderQualificationDesiredState({ zone, requestId }), null, 2)}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
