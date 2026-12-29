# Antifraud Fabric

Public, neutral desired-state and Chaincode as a Service infrastructure for an
antifraud data space.

## Boundary

This repository defines the domain-specific channel catalog, audited chaincode
requirements, explicit CCAAS packages and namespace-scoped runtime chart.
It never operates a Root Certificate Authority, orderer or production network.
Those shared-network responsibilities remain with the independent Root
operator and its signed governance reconciler.

The domain repository may produce a plan-only desired-state request. It cannot
join a peer, admit an organization, approve or commit chaincode, or apply a
Kubernetes workload to the shared network.

## Current scope

The first bounded channel family is:

- `qualification-education-eu`
- `qualification-education-na`

Here `eu` and `na` are federation zones, not countries or country
subdivisions. Organization identity remains in `identity-<zone>` and natural
person identity remains in its separately governed global identity plane.

The target qualification plane needs `artifact-sc`, `artifactevent-sc`,
`credential-sc` and `evidence-sc`. Their existing implementations are not
automatically approved for this domain. The catalog deliberately marks the
qualification profile as `pending-validation` until tests prove protected
ledger references, document-content identifiers, employer and issuer
provenance, qualification lifecycle, restart persistence and authoritative
readback.

### Regional organization identity plan

`governance/organization-identity-plan.json` records representative jurisdiction
assignments for planning. APAC uses `identity-apac`; mainland China uses
`identity-cn` with separate membership approval; West and South Asia, including
India, uses `identity-wsa`. Test Network and production use the same channel
names on independently governed networks. The mapping is derived from the
organization's registered jurisdiction. The example assignments are not a
production admission catalog or evidence of channel membership. Natural person
identity has its own `identity-global` plane.

```bash
node scripts/render-organization-identity-plan.mjs test-network CN \
  urn:uuid:00000000-0000-4000-8000-000000000001
```

### Peer membership and committed definitions

From an enrolled peer CLI context, use the planned jurisdiction to check
membership and compare the supplied expected definitions to the committed
definitions on that channel. The input JSON is a nonempty array of definition
coordinates, each with `name`, `version` and numeric `sequence`. Supply the
coordinates from the approved governance record for the target environment.

```bash
node scripts/check-organization-identity-peer.mjs test-network CA-BC \
  urn:uuid:00000000-0000-4000-8000-000000000001 approved-definitions.json
```

Exit status 0 means the selected peer is joined and its committed definitions
match the supplied coordinates. Exit status 1 reports a missing membership or
a missing or different definition. Exit status 2 reports unavailable or
invalid readback. The command performs peer reads. End-to-end acceptance
still requires the deployed Gateway identity to commit a write and to read the
record and transaction back on the expected channel.

## Usage

Render a non-mutating desired-state request:

```bash
node scripts/render-qualification-desired-state.mjs na \
  urn:uuid:00000000-0000-4000-8000-000000000001
```

Package an explicitly configured CCAAS service connection:

```bash
scripts/package-ccaas.sh evidence-v2 evidence-sc:9999 true artifacts/evidence-v2.tgz
```

Render the runtime only after an immutable image digest and governed package ID
exist:

```bash
helm template qualification-evidence charts/qualification-ccaas \
  --set image.repository=registry.invalid/qualification-evidence \
  --set image.digest=sha256:0000000000000000000000000000000000000000000000000000000000000000 \
  --set chaincode.name=evidence-sc \
  --set chaincode.packageId=evidence-v2:0000000000000000000000000000000000000000000000000000000000000000
```

These commands create local artifacts only. They are not deployment evidence.

## Release boundary

This repository is not an npm package and its publication guard always fails.
A reviewed catalog request, CCAAS archive and Helm rendering are inputs to the
external signed governance process; they do not prove that a channel exists or
that a chaincode definition has been approved or committed.

## License

Copyright 2026 Antifraud Services Inc. Licensed under Apache-2.0.
