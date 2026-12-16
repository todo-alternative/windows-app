#!/bin/sh
# Signs one program in place with Azure Artifact Signing, for installer.sh:
#
#   ./tools/get-deps.sh --jsign     # once
#   SIGN=$PWD/tools/sign.sh ./installer.sh
#
# It signs as whoever the Azure CLI is logged in as, who needs the role
# "Artifact Signing Certificate Profile Signer" on the certificate profile.
# In CI that is the release workflow (README, "Signing"). These say what to
# sign with:
#   SIGNING_ENDPOINT    the account's region, such as eus.codesigning.azure.net
#   SIGNING_ACCOUNT     the Artifact Signing account
#   SIGNING_PROFILE     the certificate profile in it
# The certificates last 3 days, so jsign also timestamps what it signs, which
# keeps the signature valid after that.
set -eu
[ $# -eq 1 ] && [ -f "$1" ] || { echo "Usage: tools/sign.sh <file>" >&2; exit 1; }
: "${SIGNING_ENDPOINT:?is not set}" "${SIGNING_ACCOUNT:?is not set}" "${SIGNING_PROFILE:?is not set}"
jar=$(dirname "$0")/../.deps/jsign.jar
[ -f "$jar" ] || { echo "Run ./tools/get-deps.sh --jsign first" >&2; exit 1; }

# As the portal shows it, the endpoint is a URL; jsign wants the host.
endpoint=${SIGNING_ENDPOINT#https://}
endpoint=${endpoint%/}

# In the environment, as other users could see it among the arguments.
SIGNING_TOKEN=$(az account get-access-token --resource https://codesigning.azure.net --query accessToken --output tsv)
[ -n "$SIGNING_TOKEN" ] || { echo "The Azure CLI gave no token" >&2; exit 1; }
export SIGNING_TOKEN

java -jar "$jar" --storetype TRUSTEDSIGNING --keystore "$endpoint" --storepass env:SIGNING_TOKEN \
  --alias "$SIGNING_ACCOUNT/$SIGNING_PROFILE" "$1"
