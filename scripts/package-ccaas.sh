#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 4 ]]; then
  echo "Usage: $0 <label> <service-address> <tls-required:true|false> <output.tgz>" >&2
  exit 1
fi

label="$1"
service_address="$2"
tls_required="$3"
output="$4"
if [[ ! "${label}" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]]; then
  echo "label must use Fabric-safe characters." >&2
  exit 1
fi
if [[ ! "${service_address}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*:[1-9][0-9]{0,4}$ ]]; then
  echo "service-address must be a DNS name and port." >&2
  exit 1
fi
if [[ "${tls_required}" != "true" && "${tls_required}" != "false" ]]; then
  echo "tls-required must be true or false." >&2
  exit 1
fi

work_dir="$(mktemp -d)"
trap 'rm -rf "${work_dir}"' EXIT

printf '{"address":"%s","dial_timeout":"10s","tls_required":%s}\n' \
  "${service_address}" "${tls_required}" > "${work_dir}/connection.json"
COPYFILE_DISABLE=1 tar --exclude='._*' --exclude='.DS_Store' \
  -czf "${work_dir}/code.tar.gz" -C "${work_dir}" connection.json
printf '{"path":"","type":"ccaas","label":"%s"}\n' "${label}" \
  > "${work_dir}/metadata.json"

mkdir -p "$(dirname "${output}")"
COPYFILE_DISABLE=1 tar --exclude='._*' --exclude='.DS_Store' \
  -czf "${output}" -C "${work_dir}" metadata.json code.tar.gz

shasum -a 256 "${output}" | awk '{print $1}'
