# Antifraud Fabric agent contract

Use red-green-refactor test-driven development. Every test file begins with a
flow-contract comment. Run test and Helm gates sequentially; do not launch
parallel suites on local developer hardware.

This repository owns domain desired state, audited chaincode sources, CCAAS
packaging and namespace-scoped runtime templates. It does not own or contain a
Root CA, orderer, production inventory, MSP private material, cluster target,
tenant, host or operator credential.

Never run direct production channel, lifecycle or Kubernetes mutations. A Root
operator applies an exact signed governance decision through its separately
owned reconciler. A rendered plan, Helm template or committed definition is not
proof that a channel or chaincode is live.

Keep the repository public-safe and product-neutral. Do not copy organization
profiles, personal data, credentials, hostnames, cloud projects or deployment
evidence from a source infrastructure repository.
