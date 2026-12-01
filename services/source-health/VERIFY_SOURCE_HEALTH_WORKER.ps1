# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

Write-Host "READ-ONLY / LOCAL VERIFICATION"
Write-Host "No deploy and no remote D1 write is performed."

node ".\tests\test_source_health_worker.mjs"
if ($LASTEXITCODE -ne 0) { throw "Node unit tests failed." }

Write-Host ""
Write-Host "Checking Wrangler configuration syntax with pinned wrangler 4.140.0..."
npx --yes wrangler@4.140.0 deploy --dry-run --config ".\wrangler.source-health.toml" --outdir ".\.dryrun-dist"
if ($LASTEXITCODE -ne 0) { throw "Wrangler dry-run failed." }

Write-Host ""
Write-Host "VERIFY_SOURCE_HEALTH_WORKER=PASS"
Write-Host "No production changes were made."
