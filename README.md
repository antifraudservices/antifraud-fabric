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

Pass `--members approved-msps.json` to compare the channel's committed
application membership with the exact set of approved MSP IDs. The file is an
array of nonempty MSP IDs from the approved governance decision for this
channel. The checker reads `GetConfigBlock` from the current peer and uses
`configtxlator` on PATH to decode it locally. It checks the channel embedded
in the block and reports the block number, configuration sequence and any
missing or unexpected application MSP IDs. A membership mismatch returns
`members-differ` and exit status 1. Invalid or unavailable configuration
returns exit status 2. The report does not expose certificate bodies.

For mainland China, use the separately approved membership document for
`identity-cn`. Use its own approval even when another region has an
organization in common. A successful check establishes membership against
the supplied approval at the observed configuration sequence.

After an authorized Gateway operation commits a test write, save its
transaction ID and the exact expected organization record in a private
receipt file. Pass the verified tenant jurisdiction separately and include
the approved `organization-sc` coordinates in the definitions file.
The optional file has `transactionId` and `organization` properties. The
organization includes its `orgId`, credential and audit fields. Its audit
transaction must match the receipt's transaction ID.

```bash
node scripts/check-organization-identity-peer.mjs test-network CA-BC \
  urn:uuid:00000000-0000-4000-8000-000000000001 approved-definitions.json \
  --receipt gateway-write-receipt.json
```

The command compares the record and its transaction history in the selected
channel using `GetOrganization` and `GetOrganizationHistory`. It queries
the same peer for the committing block using the exact transaction ID.
The block must contain that ID once in the selected channel and identify
it as a valid endorser transaction. The command rereads the current
organization after checking the block. The report includes the channel,
chaincode coordinates, transaction ID, block number, validation code and
verification status when available. The record and credential stay in
private input and peer responses. A different state, different history
or nonzero validation code reports `write-differs` and exits with status 1.
An unavailable peer or malformed block returns exit status 2. Retain the
authenticated Gateway request and commit receipt as separate evidence of
which Gateway performed the write.
[Fabric 2.5.7 ledger queries](https://github.com/hyperledger/fabric/blob/v2.5.7/core/scc/qscc/query.go)
[Fabric block metadata](https://github.com/hyperledger/fabric-protos/blob/main/common/common.proto)

For deployed Gateway acceptance, also pass `--submitter approved-gateway.json`.
Use an independent enrollment record for the exact Gateway signing
identity at the time of the write. The JSON file supplies `mspId` and
`certificateFingerprintSha256`, the 64 lowercase hexadecimal characters
of the SHA-256 fingerprint of the enrolled X.509 certificate in DER
form, with no separators. Derive the approval from the certificate
inventory independently of the receipt and queried block.

The verifier compares the approved MSP and certificate fingerprint with
the creator in the exact validated transaction. It requires
`write.submitter: "matches"` for Gateway attribution. A different
certificate from the same MSP returns `write-differs`. The cert, MSP
and fingerprint of the creator are omitted from the report. The receipt
check without `--submitter` verifies the transaction and current state.
[Fabric transaction headers and serialized identities](https://hyperledger.github.io/fabric-protos/protos.html)

### Deployment attribution preflight

Before collecting per-Gateway write receipts, compare the independently
intended deployments with their live enrollment metadata.

```bash
node scripts/check-gateway-fabric-attribution.mjs private-gateway-inventory.json
```

The private JSON supplies `network` as `test-network` or `network`,
`expectedDeployments` as the list of approved deployment labels, and
`deployments` as the observations. Each observation supplies `deployment`,
`network`, `ledgerEnabled`, `mspId`, `certificateFingerprintSha256`
and `certificateCurrent`. Read the certificate from the effective runtime
configuration and compute the DER fingerprint. Never copy the signing key
or the certificate into the inventory. A missing workload has no entry in
`deployments`.

Each observation also supplies `signingPublicKeyFingerprintSha256` and
`signingKeyMatchesCertificate`. Run `readGatewaySignerEvidence` within
the observing workload to derive the SHA-256 fingerprint of the
certificate's DER SubjectPublicKeyInfo and verify that its configured
private key matches. The helper returns only identity metadata. Keep
the resulting private inventory separate from the released report.

The command reports labels and statuses. It rejects a shared certificate
or a shared signing key, including freshly issued certificates that reuse
the same key. Exit status 0 means the observed enrollments are distinct.
Exit status 1 identifies an incomplete or ambiguous inventory. Exit
status 2 means the inventory could not be verified. This preflight does
not approve enrollments or verify committed transactions.

### Deployed write verification

Use the required-evidence mode for Test Network or production acceptance:

```bash
node scripts/check-organization-identity-peer.mjs --deployed test-network CN \
  urn:uuid:00000000-0000-4000-8000-000000000001 approved-definitions.json \
  --channel-binding approved-test-network-channel.json \
  --members approved-china-msps.json --receipt gateway-write-receipt.json \
  --submitter approved-gateway.json
```

This mode requires the approved channel binding, application membership, write
receipt and enrolled Gateway submitter. The submitter's MSP must appear in the
approved application membership for the selected regional channel. The channel
binding JSON contains `channel` and `genesisSha256`. For a jurisdiction outside
the public planning examples, also supply `country`, the exact uppercase
country code from the governing approval. A binding cannot override an
existing planning example or reuse mainland China's channel for another
country. Use the previously approved SHA-256 fingerprint
of the serialized Fabric block zero, the same fingerprint used by SOS Gateway.
The checker reads block zero from the selected peer. An independent network
can reuse the channel name and membership identifiers. A different genesis
reports `network-differs` with exit status 1 before checking any write.
An unavailable or malformed genesis read returns exit status 2.

A successful report has `proof: "deployed"`, `status: "matches"`,
`genesisSha256` and `write.submitter: "matches"`.
It checks the approved application membership before and after validating the
write. The write must follow the latest configuration block, and that
configuration must stay the same throughout verification. A changed
configuration reports `configuration-changed` with exit status 1. Take a
fresh authorized write after a configuration change. Keep the membership
approval, Gateway enrollment record and write receipt as separate evidence.

For signing key acceptance, include the approved `cryptographickey-sc` and
`subjectkeybinding-sc` definitions. Add `signingKey` to the private receipt
with `key` and `binding` entries. Each entry supplies its distinct
`transactionId` and exact committed `record`. The checker binds both
records to the receipt's organization and ties the active signing key
thumbprint to the DID verification method in the binding. It checks the
current records, ledger history, commit validation codes and approved
Gateway creator for both writes. Require `signingKey.key.status` and
`signingKey.binding.status` to be `verified` for this acceptance step.
The report contains transaction references only. Keep the private receipt
outside version control.

The isolated `identity-cn` test used a dedicated Gateway client and a
separate operator certificate within the same development MSP. Block 3
validated transaction
`7b141409d4f34e385539869b2ef4df1a9bd537ba244d8181286395f7b22b2010`
with code 0. The verifier matched the Gateway and rejected the operator
as submitter. This proof used local synthetic enrollments.

The 2026-12-29 isolated local Fabric run committed a synthetic
`organization-sc` write in `identity-cn` using a development peer identity.
The command confirmed the current record and history for transaction
`e843feafa620531f0ac1de3673cecff918f95f1ef08eef453749ad612d4274da`.
A separate APAC check returned `channel-not-joined` on that peer.
This run covers the peer checker and the synthetic write. Deployed Gateway
identity and OVH membership require their own evidence.

The follow-up block-check run returned block 3 and validation code 0 for
local transaction
`2c17a2f1430864ad5e1c15da162d5522f54c80fb53c8a93776827e71845cc754`
in `identity-cn`. The exact record, organization history and block from
the query matched the committed transaction in the isolated peer and
orderer blocks.

A second isolated local Fabric run installed and committed
`organization-sc` independently in all three channels. A development
Gateway client derived each channel from the registered-jurisdiction
fixture and recorded a different organization credential under the same
synthetic organization reference. Readback returned only the credential
and transaction for the selected channel. The peer checker verified each
write, organization history and expected local application membership.
It rejected a mismatched membership manifest for mainland China.
All three transaction IDs matched the peer and orderer blocks with
validation code 0.

| Jurisdiction | Channel | Block | Committed transaction ID |
| --- | --- | ---: | --- |
| JP | `identity-apac` | 3 | `df4bdbec71ea4638958c62e4632658be19de53a3426d210475d6090859f593e0` |
| CN | `identity-cn` | 3 | `66ec8ed8836a9d32a6b9577acbf794960cd46d0e5b6519056842567dd2f330e3` |
| IN | `identity-wsa` | 3 | `ad9453e331556dfc067913900c55442db83980a873ae01979ff321f8a35af2f4` |

The isolated network uses one synthetic development MSP. The membership
manifests and checks are channel-specific. The approved OVH member sets
and authenticated writes by the deployed Gateway identities remain
required for Test Network acceptance.

### Separate mainland China membership in the local Fabric trial

The isolated Fabric trial on 30 December 2026 used two synthetic peer
organizations. The APAC and West and South Asia channels admitted
`Org1MSP`. The mainland China channel admitted only `Org2MSP`.
Each channel committed its own `organization-sc` definition and one
`CreateOrganization` for the same synthetic organization reference,
with a different synthetic credential on each channel.

| Registered jurisdiction | Channel | Approved local MSP | Block | Committed transaction |
| --- | --- | --- | ---: | --- |
| JP | `identity-apac` | `Org1MSP` | 3 | `768b7c9e96e45d040f4277702750986924b9827d1de44f18f6c9b0af43f4c037` |
| CN | `identity-cn` | `Org2MSP` | 3 | `a8881b112c226f614d1a4712d794556a33792c24a4c91f913b43dec386845613` |
| IN | `identity-wsa` | `Org1MSP` | 3 | `4a87af540269530151ee3d3157b9d1ced243de239fab143d5a1064a58df11171` |

The checker verified every exact record, transaction history and creator
certificate, and observed the same committed membership before and after
the readback. All three transactions had validation code 0. An unrelated
client attempting the write was denied on each channel. The enrolled client
confirmed the foreign write created no record, and the peer from the other
organization reported no membership. This was an isolated local topology
with synthetic certificates. It supplies no OVH enrollment evidence.

### Organization key registration in the local Fabric trial

A second isolated local trial committed the organization record in block 7,
the public key thumbprint and metadata through `cryptographickey-sc` in
block 8, and the organization-to-key binding through
`subjectkeybinding-sc` in block 9. All three writes on each channel passed
commit validation. The enrolled client queried the key and binding on
the peer, checked the same organization and key identifiers and checked
the exact DID verification method. A client from the other peer
organization was denied reads on each channel.

| Channel | Synthetic enrolled MSP | Public key registration | Organization binding |
| --- | --- | --- | --- |
| `identity-apac` | `Org1MSP` | `117d17a68f420c9c4552f32283b37c0ca6d16b5916d8529d6667bb193b1ffde0` | `85478cda6fee850514844f3b2873ddfdad39eaba05ae2161154b1c087c53ddd9` |
| `identity-cn` | `Org2MSP` | `b79ccb880e50833f167806f5df42a8222cd52dd2fcb115e9f73e05a5848cb346` | `99734992b3077cc40492794b67dce0e0653d9a1ee0fa211737eba537ff79fd2d` |
| `identity-wsa` | `Org1MSP` | `9ed49a795be3006551a8d82f843e452f300b2226d03d660998b4091560b6b1c7` | `12a40c02568151c5d24ae864ba1c45c4743959a460398d605860c4547f307c4d` |

The fixture used a fresh Ed25519 public JWK to exercise thumbprint and
binding persistence with synthetic Fabric clients. Test Network
acceptance still requires the deployed Gateway identities and the
organization's configured signing keys.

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
