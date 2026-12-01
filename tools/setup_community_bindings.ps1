# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
param(
  [Parameter(Mandatory=$true)][string]$DatabaseId
)
$ErrorActionPreference = 'Stop'
$wrangler = Join-Path (Get-Location) 'wrangler.toml'
if (!(Test-Path $wrangler)) { throw 'Run this from the Substriva repository root.' }
$text = [IO.File]::ReadAllText($wrangler)
if ($text -notmatch 'binding\s*=\s*"COMMUNITY_EVIDENCE_DB"') {
  $text += "`r`n`r`n[[d1_databases]]`r`nbinding = `"COMMUNITY_EVIDENCE_DB`"`r`ndatabase_name = `"substriva-community-evidence`"`r`ndatabase_id = `"$DatabaseId`"`r`n"
}
if ($text -notmatch 'binding\s*=\s*"COMMUNITY_MEDIA"') {
  $text += "`r`n[[r2_buckets]]`r`nbinding = `"COMMUNITY_MEDIA`"`r`nbucket_name = `"substriva-community-media`"`r`n"
}
[IO.File]::WriteAllText($wrangler,$text,(New-Object Text.UTF8Encoding($false)))
Write-Host 'Bindings written to wrangler.toml.'
Write-Host 'Now run:'
Write-Host 'npx wrangler d1 execute substriva-community-evidence --remote --file .\migrations\0002_community_evidence.sql'
