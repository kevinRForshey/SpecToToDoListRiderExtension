#!/usr/bin/env bash
# Creates the private key + self-signed certificate used to sign Kode With Kevin (KWK) plugins for
# JetBrains Marketplace. See README "Signing and publishing".
#
#   scripts/generate-signing-cert.sh [output-dir]      (default: ~/.kwk-signing)
#
# OpenSSL asks for a password to encrypt the private key; that password is PRIVATE_KEY_PASSWORD.
# Keep the output directory private and backed up. Never commit it. Use the same key for every release.
set -euo pipefail

out="${1:-$HOME/.kwk-signing}"
days="${CERT_DAYS:-3650}"
subject="${CERT_SUBJECT:-/CN=Kode With Kevin/O=Kode With Kevin (KWK)}"

if [[ -e "$out/private.pem" || -e "$out/chain.crt" ]]; then
    echo "error: $out already contains private.pem or chain.crt; refusing to overwrite an existing signing key." >&2
    exit 1
fi

# Only lock down a directory this script creates; never change the permissions of an existing one.
if [[ ! -d "$out" ]]; then
    mkdir -p "$out"
    chmod 700 "$out"
fi

# Work in a private temporary directory and move the finished files into place only at the end, so a failed or
# interrupted run (wrong password, Ctrl-C) leaves nothing behind and can simply be run again.
work="$(mktemp -d "$out/.signing-tmp.XXXXXX")"
trap 'rm -rf "$work"' EXIT

echo "Generating 4096-bit RSA private key (you will be asked for a password)..."
openssl genpkey -aes-256-cbc -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out "$work/private_encrypted.pem"
echo "Converting it to the traditional RSA format the signer expects (enter the same password)..."
openssl rsa -in "$work/private_encrypted.pem" -out "$work/private.pem" -aes256 -traditional

echo "Creating self-signed certificate valid for $days days (enter the password again)..."
openssl req -key "$work/private.pem" -new -x509 -days "$days" -subj "$subject" -out "$work/chain.crt"
chmod 600 "$work/private.pem" "$work/chain.crt"

mv "$work/chain.crt" "$out/chain.crt"
mv "$work/private.pem" "$out/private.pem"

cat <<EOF

Done. Files in $out:
  private.pem  encrypted private key   -> PRIVATE_KEY_FILE   (or its contents as PRIVATE_KEY)
  chain.crt    certificate chain       -> CERTIFICATE_CHAIN_FILE (or its contents as CERTIFICATE_CHAIN)

Local signing:
  export CERTIFICATE_CHAIN_FILE=$out/chain.crt
  export PRIVATE_KEY_FILE=$out/private.pem
  read -rs PRIVATE_KEY_PASSWORD && export PRIVATE_KEY_PASSWORD   # prompts without echo, so it stays out of shell history
  ./gradlew signPlugin verifyPluginSignature

GitHub Actions secrets (Settings -> Secrets and variables -> Actions):
  gh secret set CERTIFICATE_CHAIN < $out/chain.crt
  gh secret set PRIVATE_KEY < $out/private.pem
  gh secret set PRIVATE_KEY_PASSWORD
  gh secret set PUBLISH_TOKEN
EOF
