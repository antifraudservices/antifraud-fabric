# Changelog

## Unreleased

- Verify deployed routes outside the public country examples only with an exact country and channel in the governing approval.

- Require the approved Gateway submitter to belong to the application MSP membership of its regional channel before attempting deployed readback.

- Require verified signing-key binding and reject shared public keys when checking independent deployed Fabric identities.

- Require the approved network genesis fingerprint before accepting deployed regional identity writes.

- Verify regional organization signing-key and DID binding receipts against the approved Gateway creator, committed blocks and current peer records.

- Record isolated regional Fabric commits and readback for organization public key thumbprints and DID verification-method bindings.

- Check candidate Fabric attribution across intended Gateway deployments and report shared certificates, disabled ledger bindings and missing enrollments without exposing fingerprint or MSP values.

- Require an approved membership set, Gateway enrollment and a fresh committed write in the deployed acceptance check. Reject a configuration change during or since the write.

- Attribute a committed organization write to the approved Gateway MSP and exact enrolled certificate, and reject a different client in the same MSP.

- Require a valid transaction in the exact regional peer block when verifying an organization write receipt, and record its block number and validation code.

- Verify isolated Fabric organization writes, record and history readback, channel membership and committed block evidence across APAC, mainland China and West and South Asia.

- Compare the committed application MSP set against the separately approved organization identity channel membership.

- Verify an optional Gateway organization write receipt against the exact record and its transaction history on the jurisdiction-selected peer.

- Compare the selected peer's regional identity channel and committed chaincode coordinates with the supplied governance expectations.

- Add a plan-only jurisdiction map for organization identity, including independently approved mainland China membership and the APAC and West and South Asia channel names.

- Allow the issuer to revoke a confirmed qualification anchor and keep the
  revoked state terminal while retaining the evidence references.

- Add audited identity and qualification evidence chaincodes for the real
  local-network gate. They reject confidential claims, attachment bytes and
  key material, enforce their governed channels, and persist only minimized
  anchors and authorized qualification decisions.

- Define the first education-qualification channel catalog for the `eu` and
  `na` federation zones.
- Add plan-only desired-state rendering with an explicit external Root mutation
  boundary.
- Add CCAAS connection packaging and a namespace-scoped Helm runtime that
  requires immutable image digests and governed package identifiers.
- Record qualification-ledger validation as pending instead of treating an
  existing generic evidence contract as accepted.
