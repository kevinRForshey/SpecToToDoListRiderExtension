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

if [[ -e "$out/private.pem" ]]; then
    echo "error: $out/private.pem already exists; refusing to overwrite an existing signing key." >&2
    exit 1
fi

mkdir -p "$out"
chmod 700 "$out"

echo "Generating 4096-bit RSA private key (you will be asked for a password)..."
openssl genpkey -aes-256-cbc -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out "$out/private_encrypted.pem"
echo "Converting it to the traditional RSA format the signer expects (enter the same password)..."
openssl rsa -in "$out/private_encrypted.pem" -out "$out/private.pem" -aes256 -traditional
rm "$out/private_encrypted.pem"

echo "Creating self-signed certificate valid for $days days (enter the password again)..."
openssl req -key "$out/private.pem" -new -x509 -days "$days" -subj "$subject" -out "$out/chain.crt"
chmod 600 "$out/private.pem" "$out/chain.crt"

cat <<EOF

Done. Files in $out:
  private.pem  encrypted private key   -> PRIVATE_KEY_FILE   (or its contents as PRIVATE_KEY)
  chain.crt    certificate chain       -> CERTIFICATE_CHAIN_FILE (or its contents as CERTIFICATE_CHAIN)

Local signing:
  export CERTIFICATE_CHAIN_FILE=$out/chain.crt
  export PRIVATE_KEY_FILE=$out/private.pem
  export PRIVATE_KEY_PASSWORD='<your password>'
  ./gradlew signPlugin verifyPluginSignature

GitHub Actions secrets (Settings -> Secrets and variables -> Actions):
  gh secret set CERTIFICATE_CHAIN < $out/chain.crt
  gh secret set PRIVATE_KEY < $out/private.pem
  gh secret set PRIVATE_KEY_PASSWORD
  gh secret set PUBLISH_TOKEN
EOF
