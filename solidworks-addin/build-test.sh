#!/usr/bin/env bash
# Builds the add-in and runs its tests. No SOLIDWORKS is started.
set -e
cd "$(dirname "$0")"
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
DOTNET=${DOTNET:-dotnet}
$DOTNET build -c Release src/HeliosVault.csproj -v q
$DOTNET build -c Release tests/HeliosVault.Tests.csproj -v q
tests/bin/Release/net48/HeliosVault.Tests.exe "$@"
