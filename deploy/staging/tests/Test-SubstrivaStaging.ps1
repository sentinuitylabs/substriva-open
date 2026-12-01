# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
#Requires -Version 5.1
<#
  Tests for the staging deployment tooling. No Cloudflare account needed.
    pwsh -File deploy/staging/tests/Test-SubstrivaStaging.ps1            (PowerShell 7)
    powershell -File deploy\staging\tests\Test-SubstrivaStaging.ps1     (Windows PowerShell 5.1)
  Part 1: pure functions in SubstrivaStaging.psm1.
  Part 2: Deploy-SubstrivaStaging.ps1 end to end against fake-wrangler.mjs (a recorded, simulated account), proving
          the fail-closed guards, that PLAN changes nothing, and that APPLY only ever touches staging.
#>
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $here '..\..\..')).Path
Import-Module (Join-Path $here '..\SubstrivaStaging.psm1') -Force -DisableNameChecking
$script:pass = 0; $script:fail = 0
function Assert { param([bool]$Cond, [string]$Name) if ($Cond) { $script:pass++; Write-Host "PASS $Name" -ForegroundColor Green } else { $script:fail++; Write-Host "FAIL $Name" -ForegroundColor Red } }

# ------------------------------------------------------------------------------- part 1: pure functions
Assert ((Test-StagingHostname '').Count -eq 1) 'hostname required'
Assert ((Test-StagingHostname 'staging.substriva.com.au').Count -eq 0) 'recommended hostname accepted'
Assert ((Test-StagingHostname 'pilot-staging.substriva.com.au').Count -eq 0) 'staging in first label accepted'
Assert ((Test-StagingHostname 'substriva.com.au').Count -gt 0) 'production-looking hostname refused'
Assert ((Test-StagingHostname 'www.staging.example.com').Count -gt 0) 'staging only in a later label refused'
Assert ((Test-StagingHostname 'https://staging.example.com/app').Count -gt 0) 'URL instead of hostname refused'
Assert ((Test-StagingHostname 'substriva-staging.pages.dev').Count -gt 0) 'pages.dev alias refused'
Assert ((Test-StagingHostname 'Staging.Example.com').Count -gt 0) 'upper case refused'
Assert ((Test-StagingHostname 'staging.example.com' -ProductionHostnames @('staging.example.com')).Count -gt 0) 'equal to declared production hostname refused'
Assert ((Test-StagingD1Name '').Count -eq 1) 'D1 name required'
Assert ((Test-StagingD1Name 'substriva-partners-staging').Count -eq 0) 'recommended D1 name accepted'
Assert ((Test-StagingD1Name 'substriva-partners' -ProductionD1Names @('substriva-partners')).Count -ge 2) 'production D1 name refused'
Assert ((Test-StagingD1Name 'Substriva_Staging').Count -gt 0) 'invalid D1 name refused'
Assert ((Test-StagingProjectName 'substriva' -ProductionProjects @('substriva')).Count -ge 2) 'production Pages project refused'
Assert ((Test-StagingProjectName 'substriva-staging').Count -eq 0) 'staging Pages project accepted'
Assert ((Test-AccessTeamDomain 'https://team.cloudflareaccess.com').Count -eq 0) 'team domain accepted'
Assert ((Test-AccessTeamDomain 'https://team.example.com').Count -eq 1) 'non-Access team domain refused'
Assert ((Test-AccessAud ('a' * 64)).Count -eq 0) 'AUD accepted'
Assert ((Test-AccessAud 'abc').Count -eq 1) 'short AUD refused'
Assert ((Get-DatabaseClassification -Tables @() -MarkerValue $null) -eq 'FRESH') 'empty DB is FRESH'
Assert ((Get-DatabaseClassification -Tables @('_cf_KV', 'd1_migrations') -MarkerValue $null) -eq 'FRESH') 'Cloudflare-internal tables only is FRESH'
Assert ((Get-DatabaseClassification -Tables @('partner_users') -MarkerValue $null) -eq 'UNMARKED_DATA') 'data without marker refused'
Assert ((Get-DatabaseClassification -Tables @('partner_users', '_substriva_environment') -MarkerValue 'staging') -eq 'MARKED_STAGING') 'marked staging accepted'
Assert ((Get-DatabaseClassification -Tables @('_substriva_environment') -MarkerValue 'local') -eq 'FOREIGN_MARKER') 'foreign marker refused'
$toml = New-StagingWranglerToml -ProjectName 'substriva-staging' -D1Name 'substriva-partners-staging' -D1Id '11111111-2222-3333-4444-555555555555' -BuildRef 'staging-x' -CompatibilityDate '2026-09-01' -RateLimitNamespaceBase 7101
Assert ($toml -match 'SUBSTRIVA_ENV = "staging"') 'generated toml declares staging'
Assert ($toml -match 'RATE_LIMITS_REQUIRED = "true"') 'generated toml requires rate limits'
Assert (([regex]::Matches($toml, 'database_name = "substriva-partners-staging"')).Count -eq 2) 'both D1 bindings point at staging'
Assert ($toml -notmatch 'substriva-partners"' -and $toml -notmatch 'substriva-community-evidence"') 'no production database name in generated toml'
Assert (([regex]::Matches($toml, '\[\[ratelimits\]\]')).Count -eq 4) 'four rate-limit bindings'
Assert ($toml -match 'namespace_id = "7104"') 'distinct namespace ids'
Assert ($toml -notmatch 'CORRECTIONS_DB') 'corrections DB not bound on staging'
Assert ((Get-SecretNamesFromList "secrets:`n  - ACCESS_AUD: Value Encrypted`n  - ACCESS_TEAM_DOMAIN: Value Encrypted").Count -eq 2) 'secret list parsed'
Assert ((Get-DeploymentUrlFromOutput 'peek over at https://ab12.substriva-staging.pages.dev' 'substriva-staging') -eq 'https://ab12.substriva-staging.pages.dev') 'deployment URL parsed'
$prodIds = Get-ProductionIdentifiers -RepoRoot $repo
Assert ($prodIds.D1Names -contains 'substriva-partners') 'production D1 names read from repository toml'
Assert ($prodIds.Projects -contains 'substriva') 'production Pages project read from repository toml'

# ------------------------------------------------------------------------------- part 2: script against fake wrangler
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("substriva-staging-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$fake = Join-Path $here 'fake-wrangler.mjs'
if ($env:OS -eq 'Windows_NT') { $shim = Join-Path $tmp 'wrangler.cmd'; Set-Content -LiteralPath $shim -Value "@node `"$fake`" %*" -Encoding ASCII }
else { $shim = Join-Path $tmp 'wrangler'; Set-Content -LiteralPath $shim -Value "#!/bin/sh`nexec node `"$fake`" `"`$@`"" -Encoding ASCII; & chmod +x $shim }
$env:FAKE_MIGRATIONS_DIR = Join-Path $repo 'migrations'
$deploy = Join-Path $here '..\Deploy-SubstrivaStaging.ps1'
$psExe = (Get-Process -Id $PID).Path
$prodId = 'aaaaaaaa-0000-0000-0000-000000000001'
$stgId = 'bbbbbbbb-0000-0000-0000-000000000002'

function New-State { param([hashtable]$Override = @{})
  $s = @{ loggedIn = $true; accounts = @(@{ id = 'acc1'; name = 'Substriva' }); projects = @('substriva'); secrets = @{ }; log = @()
    d1 = @(@{ name = 'substriva-partners'; uuid = $prodId; tables = @('partner_users', 'd1_migrations'); marker = $null },
           @{ name = 'substriva-partners-staging'; uuid = $stgId; tables = @(); marker = $null }) }
  foreach ($k in $Override.Keys) { $s[$k] = $Override[$k] }
  $p = Join-Path $tmp ("state-" + [guid]::NewGuid().ToString('N').Substring(0, 6) + '.json')
  $s | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $p -Encoding UTF8
  return $p
}
function Invoke-Deploy { param([string]$State, [string[]]$Extra)
  $env:FAKE_WRANGLER_STATE = $State
  $a = @('-NoProfile', '-File', $deploy, '-StagingHostname', 'staging.substriva.example', '-StagingD1Name', 'substriva-partners-staging', '-SkipInstall', '-WranglerCommand', $shim) + $Extra
  $out = & $psExe @a 2>&1 | Out-String
  return [pscustomobject]@{ Code = $LASTEXITCODE; Out = $out; State = (Get-Content -LiteralPath $State -Raw | ConvertFrom-Json) }
}
function Get-Calls { param($State, [string]$Pattern) return @($State.log | Where-Object { ($_.argv -join ' ') -match $Pattern }) }

$r = Invoke-Deploy (New-State @{ loggedIn = $false })
Assert ($r.Code -eq 1 -and $r.Out -match 'Not signed in') 'not signed in -> FAIL, stops'

$s = New-State @{ d1 = @(@{ name = 'substriva-partners'; uuid = $prodId; tables = @('partner_users'); marker = $null }) }
$r = Invoke-Deploy $s
Assert ($r.Code -eq 1 -and $r.Out -match "No D1 database named 'substriva-partners-staging'") 'staging DB missing -> FAIL with instruction'

$s = New-State @{ d1 = @(@{ name = 'substriva-partners'; uuid = $prodId; tables = @('partner_users'); marker = $null },
                          @{ name = 'substriva-partners-staging'; uuid = $prodId; tables = @(); marker = $null }) }
$r = Invoke-Deploy $s @('-Apply')
Assert ($r.Code -eq 1 -and $r.Out -match 'belongs to production') 'staging name resolving to a PRODUCTION uuid -> FAIL'
Assert ((Get-Calls $r.State 'execute').Count -eq 0) '... and no SQL was executed at all'

$s = New-State @{ d1 = @(@{ name = 'substriva-partners'; uuid = $prodId; tables = @('partner_users'); marker = $null },
                          @{ name = 'substriva-partners-staging'; uuid = $stgId; tables = @('partner_users', 'events'); marker = $null }) }
$r = Invoke-Deploy $s @('-Apply')
Assert ($r.Code -eq 1 -and $r.Out -match 'no staging marker') 'database with data but no marker -> FAIL (could be production)'
Assert ((Get-Calls $r.State 'execute .*--file|migrations apply|pages deploy|secret put').Count -eq 0) '... and nothing was written'

$s = New-State @{ d1 = @(@{ name = 'substriva-partners'; uuid = $prodId; tables = @('partner_users'); marker = $null },
                          @{ name = 'substriva-partners-staging'; uuid = $stgId; tables = @('_substriva_environment'); marker = 'local' }) }
$r = Invoke-Deploy $s @('-Apply')
Assert ($r.Code -eq 1 -and $r.Out -match "marker says 'local'") 'foreign marker -> FAIL'

$r = Invoke-Deploy (New-State) @()
Assert ($r.Code -eq 0 -and $r.Out -match 'PLAN PASS') 'PLAN on a fresh staging DB passes'
Assert ((Get-Calls $r.State 'execute .*--file|migrations apply|pages deploy|secret put|project create').Count -eq 0) 'PLAN wrote nothing to Cloudflare'
Assert ($null -eq $r.State.d1[1].marker) 'PLAN did not mark the database'

$aud = ('c' * 64)
$r = Invoke-Deploy (New-State) @('-Apply', '-AccessTeamDomain', 'https://substriva-test.cloudflareaccess.com', '-AccessAud', $aud)
$st = $r.State
$stg = @($st.d1 | Where-Object { $_.name -eq 'substriva-partners-staging' })[0]
$prd = @($st.d1 | Where-Object { $_.name -eq 'substriva-partners' })[0]
Assert ($stg.marker -eq 'staging') 'APPLY marked the staging DB'
Assert (@($stg.applied).Count -eq 9) 'APPLY applied the 9 bootstrap migrations to staging'
Assert ($null -eq $prd.marker -and -not ($prd.PSObject.Properties.Name -contains 'applied')) 'production DB untouched (no marker, no migrations)'
$markerIdx = [array]::IndexOf(@($st.log | ForEach-Object { ($_.argv -join ' ') -match 'execute .*--file' }), $true)
$applyIdx = [array]::IndexOf(@($st.log | ForEach-Object { ($_.argv -join ' ') -match 'migrations apply' }), $true)
Assert ($markerIdx -ge 0 -and $applyIdx -gt $markerIdx) 'marker written BEFORE migrations'
$d1Calls = Get-Calls $st '^d1 (execute|migrations)'
Assert (@($d1Calls | Where-Object { $_.configDb -ne 'substriva-partners-staging' }).Count -eq 0) 'every D1 call used the generated staging-only config'
Assert (@($st.log | Where-Object { $_.cwd -eq $repo }).Count -eq 0) 'no wrangler call ran in the repository root (production wrangler.toml never read)'
Assert (@($st.projects) -contains 'substriva-staging') 'staging Pages project created'
Assert ($st.deployed.project -eq 'substriva-staging') 'deployed to the staging project only'
Assert ((Test-Path -LiteralPath (Join-Path $st.deployed.cwd 'wrangler.toml')) -and ((Get-Content -LiteralPath (Join-Path $st.deployed.cwd 'wrangler.toml') -Raw) -match 'database_id = "bbbbbbbb-0000-0000-0000-000000000002"')) 'deploy used the staging database id'
Assert (@($st.secrets.'substriva-staging') -contains 'ACCESS_AUD' -and @($st.secrets.'substriva-staging') -contains 'ACCESS_TEAM_DOMAIN') 'Access secrets set on the staging project'
Assert (-not ($st.secrets.PSObject.Properties.Name -contains 'substriva')) 'no secret set on the production project'
Assert (@(Get-Calls $st 'secret put' | Where-Object { $_.stdinLength -gt 0 }).Count -eq 2) 'secret values passed on stdin (never on the command line)'
Assert (-not ((($st.log | ForEach-Object { $_.argv -join ' ' }) -join "`n") -match $aud)) 'AUD value never appears in any command line'
Assert ($r.Out -match 'STAGING URL:\s+https://staging.substriva.example/app') 'final staging URL printed'
Assert ($r.Out -match 'VERDICT: FAIL' -and $r.Out -match 'not reachable' -and $r.Out -notmatch '\[PASS \] fail-closed') 'unreachable deployment is reported as FAIL, never PASS'

$r2 = Invoke-Deploy (New-State @{ d1 = @(@{ name = 'substriva-partners-staging'; uuid = $stgId; tables = @('_substriva_environment', 'partner_users'); marker = 'staging'; applied = @() }) }) @()
Assert ($r2.Out -match 'marker = staging') 're-run on an already-marked staging DB is accepted'

Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction SilentlyContinue
Write-Host ''
Write-Host "STAGING TOOLING TESTS: $($script:pass) passed, $($script:fail) failed" -ForegroundColor $(if ($script:fail) { 'Red' } else { 'Green' })
if ($script:fail) { exit 1 }
