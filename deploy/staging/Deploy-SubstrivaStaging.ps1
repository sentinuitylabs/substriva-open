# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
#Requires -Version 5.1
<#
.SYNOPSIS
  Deploys the complete Substriva site + /app council workspace to a SEPARATE staging Cloudflare Pages project,
  bound to a SEPARATE staging D1 database, and prints a PASS/FAIL report. Never touches production.

.DESCRIPTION
  Default is PLAN mode: every check runs read-only and nothing in Cloudflare changes. Add -Apply to make changes.

  Fails closed:
    - StagingHostname and StagingD1Name are REQUIRED and must follow the staging naming convention.
    - The staging D1 database must not be a production database: checked by name, by resolved UUID against every
      production database the repository and the account know about, and by an environment marker written into
      the staging database. A database that has tables but no staging marker is refused.
    - The deployed code itself refuses to serve data if its database does not carry the staging marker.
    - Every Wrangler call uses a GENERATED staging-only configuration in a separate folder. The repository's
      production wrangler.toml is never read by Wrangler during this script.

  Steps: inputs -> tools -> Cloudflare sign-in -> production identifiers -> staging D1 guard -> build, lint,
  typecheck, tests -> (Apply) marker + migrations 0002-0010 -> verify 0010 -> Pages project -> secrets ->
  (Apply) deploy -> post-deploy probes -> report.

.EXAMPLE
  # Read-only plan
  .\deploy\staging\Deploy-SubstrivaStaging.ps1 -StagingHostname staging.example.com.au -StagingD1Name substriva-partners-staging

.EXAMPLE
  # Apply (first run also sets the two Access secrets)
  .\deploy\staging\Deploy-SubstrivaStaging.ps1 -StagingHostname staging.example.com.au -StagingD1Name substriva-partners-staging `
     -AccessTeamDomain https://yourteam.cloudflareaccess.com -AccessAud <64-hex AUD of the STAGING Access app> -Apply

.EXAMPLE
  # Full rehearsal on this machine (local D1 + wrangler pages dev). No Cloudflare account involved.
  .\deploy\staging\Deploy-SubstrivaStaging.ps1 -StagingHostname staging.example.com.au -StagingD1Name substriva-partners-staging -LocalRehearsal
#>
[CmdletBinding()]
param(
  [string]$StagingHostname,
  [string]$StagingD1Name,
  [string]$PagesProject = 'substriva-staging',
  [string]$AccessTeamDomain,
  [string]$AccessAud,
  [string]$AccountId,
  [string[]]$ProductionD1Names = @('substriva-partners', 'substriva-community-evidence', 'substriva-corrections'),
  [string[]]$ProductionHostnames = @(),
  [string[]]$ProductionPagesProjects = @('substriva'),
  [string]$StagingR2Bucket,
  [string]$PilotSqlFile,
  [int]$RateLimitNamespaceBase = 7101,
  [switch]$Apply,
  [switch]$LocalRehearsal,
  [switch]$SkipInstall,
  [int]$LocalPort = 8788,
  [string]$WranglerCommand
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Import-Module (Join-Path $PSScriptRoot 'SubstrivaStaging.psm1') -Force -DisableNameChecking
$IsWin = ($env:OS -eq 'Windows_NT')
$Stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$ReportDir = Join-Path $PSScriptRoot 'reports'
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Mode = 'PLAN'
if ($Apply) { $Mode = 'APPLY' }
if ($LocalRehearsal) { $Mode = 'LOCAL_REHEARSAL' }

# ----------------------------------------------------------------------------------------- report
$Checks = New-Object System.Collections.Generic.List[object]
function Add-Check {
  param([string]$Area, [string]$Name, [ValidateSet('PASS', 'FAIL', 'WARN', 'SKIP', 'KNOWN')][string]$Status, [string]$Detail = '')
  $Checks.Add([pscustomobject]@{ Area = $Area; Check = $Name; Status = $Status; Detail = $Detail })
  $colour = @{ PASS = 'Green'; FAIL = 'Red'; WARN = 'Yellow'; SKIP = 'DarkGray'; KNOWN = 'Yellow' }[$Status]
  Write-Host ('  [{0,-5}] {1}: {2}{3}' -f $Status, $Area, $Name, $(if ($Detail) { " - $Detail" } else { '' })) -ForegroundColor $colour
}
function Write-Step { param([string]$Text) Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }
$script:StagingUrl = $null
$script:DeploymentUrl = $null

function Complete-Report {
  param([int]$ExitCode)
  $fails = @($Checks | Where-Object { $_.Status -eq 'FAIL' }).Count
  $verdict = 'PASS'
  if ($fails -gt 0) { $verdict = 'FAIL' }
  if ($Mode -eq 'PLAN' -and $fails -eq 0) { $verdict = 'PLAN PASS (nothing was changed; re-run with -Apply)' }
  $json = Join-Path $ReportDir "staging-$Stamp.json"
  $md = Join-Path $ReportDir "staging-$Stamp.md"
  [pscustomobject]@{ mode = $Mode; verdict = $verdict; at = $Stamp; staging_hostname = $StagingHostname; staging_d1 = $StagingD1Name
    pages_project = $PagesProject; staging_url = $script:StagingUrl; deployment_url = $script:DeploymentUrl; checks = $Checks } |
    ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $json -Encoding UTF8
  $lines = @("# Substriva staging deployment report ($Stamp)", '', "Mode: **$Mode**  ", "Verdict: **$verdict**  ",
    "Staging hostname: $StagingHostname  ", "Staging D1: $StagingD1Name  ", "Pages project: $PagesProject  ", '',
    '| Status | Area | Check | Detail |', '| --- | --- | --- | --- |')
  foreach ($c in $Checks) { $lines += "| $($c.Status) | $($c.Area) | $($c.Check) | $(($c.Detail -replace '\|', '/')) |" }
  $lines | Set-Content -LiteralPath $md -Encoding UTF8
  Write-Host ''
  Write-Host '================================================================ SUBSTRIVA STAGING REPORT' -ForegroundColor Cyan
  $Checks | Format-Table -AutoSize Status, Area, Check, Detail | Out-String -Width 220 | Write-Host
  $colour = 'Green'
  if ($fails -gt 0) { $colour = 'Red' }
  Write-Host "MODE:    $Mode"
  Write-Host "VERDICT: $verdict  ($fails failing check(s))" -ForegroundColor $colour
  if ($script:StagingUrl) { Write-Host "STAGING URL:     $($script:StagingUrl)" -ForegroundColor Green }
  if ($script:DeploymentUrl) { Write-Host "DEPLOYMENT URL:  $($script:DeploymentUrl)  (direct, bypasses Access: /app and the API must refuse here)" }
  Write-Host "Report: $md"
  if ($ExitCode -ne 0) { exit $ExitCode }
  if ($fails -gt 0) { exit 1 }
  exit 0
}

# ----------------------------------------------------------------------------------------- process helpers
function Invoke-Native {
  param([string]$File, [string[]]$Arguments, [string]$WorkingDirectory = $RepoRoot, [string]$StdIn, [hashtable]$Env = @{})
  $errFile = [System.IO.Path]::GetTempFileName()
  $saved = @{}
  foreach ($k in $Env.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $Env[$k]) }
  Push-Location $WorkingDirectory
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    if ($PSBoundParameters.ContainsKey('StdIn')) { $out = $StdIn | & $File @Arguments 2> $errFile }
    else { $out = & $File @Arguments 2> $errFile }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prev
    Pop-Location
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
  }
  $err = Get-Content -LiteralPath $errFile -Raw -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $errFile -Force -ErrorAction SilentlyContinue
  return [pscustomobject]@{ ExitCode = $code; Out = (@($out) -join "`n"); Err = [string]$err }
}

$script:Wrangler = $WranglerCommand
if (-not $script:Wrangler) {
  $script:Wrangler = Join-Path $RepoRoot 'node_modules/.bin/wrangler'
  if ($IsWin) { $script:Wrangler += '.cmd' }
}
$script:StagingDir = $null
$script:WranglerEnv = @{ NO_COLOR = '1'; FORCE_COLOR = '0'; WRANGLER_SEND_METRICS = 'false'; CI = 'true' }
function Invoke-Wrangler {
  param([string[]]$Arguments, [string]$StdIn, [switch]$NoConfig)
  $wd = $RepoRoot
  $argsFull = @($Arguments)
  if ($script:StagingDir) {
    $wd = $script:StagingDir
    if (-not $NoConfig) { $argsFull += @('--config', (Join-Path $script:StagingDir 'wrangler.toml')) }
  }
  if ($PSBoundParameters.ContainsKey('StdIn')) { return Invoke-Native -File $script:Wrangler -Arguments $argsFull -WorkingDirectory $wd -StdIn $StdIn -Env $script:WranglerEnv }
  return Invoke-Native -File $script:Wrangler -Arguments $argsFull -WorkingDirectory $wd -Env $script:WranglerEnv
}

function Invoke-D1Sql {
  param([string]$Sql, [switch]$Local)
  $target = '--remote'
  if ($Local) { $target = '--local' }
  $a = @('d1', 'execute', $StagingD1Name, $target, '--json', '--command', $Sql)
  if ($Local) { $a += @('--persist-to', (Join-Path $script:StagingDir '.wrangler/state')) }
  $r = Invoke-Wrangler -Arguments $a
  return [pscustomobject]@{ Ok = ($r.ExitCode -eq 0); Rows = (Get-D1Rows (Get-JsonFromOutput $r.Out)); Raw = $r }
}

Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { Write-Verbose 'TLS setting unavailable' }
function Invoke-Probe {
  param([string]$Url, [string]$Method = 'GET', [hashtable]$Headers = @{}, [string]$Body)
  $handler = New-Object System.Net.Http.HttpClientHandler
  $handler.AllowAutoRedirect = $false
  $client = New-Object System.Net.Http.HttpClient($handler)
  $client.Timeout = [TimeSpan]::FromSeconds(20)
  try {
    $req = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($Method)), $Url)
    foreach ($k in $Headers.Keys) { [void]$req.Headers.TryAddWithoutValidation($k, $Headers[$k]) }
    if ($PSBoundParameters.ContainsKey('Body')) { $req.Content = New-Object System.Net.Http.StringContent($Body, [Text.Encoding]::UTF8, 'application/json') }
    $res = $client.SendAsync($req).GetAwaiter().GetResult()
    $text = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $loc = $null
    if ($res.Headers.Location) { $loc = $res.Headers.Location.ToString() }
    $all = @{}
    foreach ($h in $res.Headers) { $all[$h.Key.ToLowerInvariant()] = ($h.Value -join ', ') }
    foreach ($h in $res.Content.Headers) { $all[$h.Key.ToLowerInvariant()] = ($h.Value -join ', ') }
    return [pscustomobject]@{ Ok = $true; Status = [int]$res.StatusCode; Location = $loc; Body = $text; Headers = $all; Error = $null }
  } catch {
    return [pscustomobject]@{ Ok = $false; Status = 0; Location = $null; Body = ''; Headers = @{}; Error = $_.Exception.GetBaseException().Message }
  } finally { $client.Dispose() }
}

# ======================================================================================== 1. inputs
Write-Step "Substriva staging deployment - mode $Mode"
Write-Host "Repository: $RepoRoot"
$prod = Get-ProductionIdentifiers -RepoRoot $RepoRoot
$allProdD1Names = @($ProductionD1Names + $prod.D1Names | Where-Object { $_ } | Select-Object -Unique)
$allProdProjects = @($ProductionPagesProjects + $prod.Projects | Where-Object { $_ } | Select-Object -Unique)

Write-Step '1. Required inputs (fail closed)'
$inputErrors = @()
$inputErrors += Test-StagingHostname -Hostname $StagingHostname -ProductionHostnames $ProductionHostnames
$inputErrors += Test-StagingD1Name -Name $StagingD1Name -ProductionD1Names $allProdD1Names
$inputErrors += Test-StagingProjectName -Name $PagesProject -ProductionProjects $allProdProjects
$inputErrors += Test-AccessTeamDomain -Value $AccessTeamDomain
$inputErrors += Test-AccessAud -Value $AccessAud
if ($StagingR2Bucket -and $StagingR2Bucket -notmatch 'staging') { $inputErrors += "StagingR2Bucket must contain 'staging' (recommended: substriva-community-media-staging)." }
if ($inputErrors.Count -gt 0) {
  foreach ($e in $inputErrors) { Add-Check 'inputs' 'required input' 'FAIL' $e }
  Write-Host ''
  Write-Host 'Nothing was changed. Decide the missing values using deploy/staging/STAGING_NAMING_AND_DASHBOARD_STEPS.md, then re-run.' -ForegroundColor Yellow
  Complete-Report -ExitCode 2
}
Add-Check 'inputs' 'staging hostname' 'PASS' $StagingHostname
Add-Check 'inputs' 'staging D1 name' 'PASS' "$StagingD1Name (not one of: $($allProdD1Names -join ', '))"
Add-Check 'inputs' 'staging Pages project' 'PASS' "$PagesProject (not one of: $($allProdProjects -join ', '))"
$script:StagingUrl = "https://$StagingHostname/app"

# ======================================================================================== 2. tools
Write-Step '2. Tools'
foreach ($t in @('node', 'npm')) {
  if (-not (Get-Command $t -ErrorAction SilentlyContinue)) { Add-Check 'tools' $t 'FAIL' 'not found on PATH'; Complete-Report -ExitCode 1 }
}
Add-Check 'tools' 'node' 'PASS' ((& node --version) -join '')
if (-not $SkipInstall) {
  $r = Invoke-Native -File 'npm' -Arguments @('ci', '--no-audit', '--no-fund')
  if ($r.ExitCode -ne 0) { Add-Check 'tools' 'npm ci' 'FAIL' (($r.Err -split "`n" | Select-Object -Last 3) -join ' '); Complete-Report -ExitCode 1 }
  Add-Check 'tools' 'npm ci' 'PASS' 'dependencies installed from package-lock.json'
}
if (-not (Test-Path -LiteralPath $script:Wrangler) -and -not $WranglerCommand) { Add-Check 'tools' 'wrangler' 'FAIL' "not found at $script:Wrangler (run npm ci)"; Complete-Report -ExitCode 1 }

# ======================================================================================== 3. staging workspace folder
# Wrangler is only ever run from this folder, with its generated staging-only wrangler.toml.
$script:StagingDir = Join-Path ([System.IO.Path]::GetTempPath()) "substriva-staging-$Stamp"
New-Item -ItemType Directory -Force -Path $script:StagingDir | Out-Null
$compat = '2026-09-01'
$m = [regex]::Match((Get-Content -LiteralPath (Join-Path $RepoRoot 'wrangler.toml') -Raw), '(?m)^\s*compatibility_date\s*=\s*"([^"]+)"')
if ($m.Success) { $compat = $m.Groups[1].Value }
$gitSha = 'nogit'
if (Get-Command git -ErrorAction SilentlyContinue) {
  $g = Invoke-Native -File 'git' -Arguments @('rev-parse', '--short=12', 'HEAD')
  if ($g.ExitCode -eq 0 -and $g.Out) { $gitSha = $g.Out.Trim() }
}
$BuildRef = "staging-$gitSha-$Stamp"
# A placeholder id is written first so Wrangler can start; it is replaced once the real id is resolved.
$placeholderId = '00000000-0000-0000-0000-000000000000'
$tomlArgs = @{ ProjectName = $PagesProject; D1Name = $StagingD1Name; D1Id = $placeholderId; BuildRef = $BuildRef; CompatibilityDate = $compat
  RateLimitNamespaceBase = $RateLimitNamespaceBase; R2Bucket = $StagingR2Bucket }
New-StagingWranglerToml @tomlArgs | Set-Content -LiteralPath (Join-Path $script:StagingDir 'wrangler.toml') -Encoding ASCII
Add-Check 'config' 'generated staging-only wrangler.toml' 'PASS' $script:StagingDir

# ======================================================================================== 4. Cloudflare sign-in
Write-Step '4. Cloudflare account'
if ($LocalRehearsal) {
  Add-Check 'cloudflare' 'sign-in' 'SKIP' 'local rehearsal: no Cloudflare account is used'
} else {
  $w = Invoke-Wrangler -Arguments @('whoami', '--json') -NoConfig
  $who = Get-JsonFromOutput $w.Out
  if ($w.ExitCode -ne 0 -or -not (Get-JsonProp $who 'loggedIn')) {
    Add-Check 'cloudflare' 'wrangler sign-in' 'FAIL' 'Not signed in. Run: npx wrangler login'
    Complete-Report -ExitCode 1
  }
  $accounts = @()
  if (Get-JsonProp $who 'accounts') { $accounts = @(Get-JsonProp $who 'accounts') }
  if (-not $AccountId) {
    if ($accounts.Count -eq 1) { $AccountId = [string]$accounts[0].id }
    else { Add-Check 'cloudflare' 'account' 'FAIL' "Signed in to $($accounts.Count) accounts. Re-run with -AccountId <id>."; Complete-Report -ExitCode 1 }
  }
  $script:WranglerEnv['CLOUDFLARE_ACCOUNT_ID'] = $AccountId
  Add-Check 'cloudflare' 'wrangler sign-in' 'PASS' "account $AccountId"
}

# ======================================================================================== 5. staging D1 guard
Write-Step '5. Staging D1 database guard (production can never be selected)'
$stagingD1Id = $placeholderId
if ($LocalRehearsal) {
  Add-Check 'd1' 'resolve staging database' 'SKIP' 'local rehearsal uses a local D1 file in the staging folder'
} else {
  $l = Invoke-Wrangler -Arguments @('d1', 'list', '--json')
  $all = @(Get-JsonFromOutput $l.Out)
  if ($l.ExitCode -ne 0) { Add-Check 'd1' 'list databases' 'FAIL' (($l.Err -split "`n" | Select-Object -Last 2) -join ' '); Complete-Report -ExitCode 1 }
  $idOf = { param($db) if ($db.PSObject.Properties.Name -contains 'uuid') { [string]$db.uuid } else { [string]$db.id } }
  $mine = @($all | Where-Object { $_.name -eq $StagingD1Name })
  $prodIds = @($prod.D1Ids)
  foreach ($db in $all) { if ($allProdD1Names -contains $db.name) { $prodIds += (& $idOf $db).ToLowerInvariant() } }
  $prodIds = @($prodIds | Select-Object -Unique)
  if ($mine.Count -eq 0) {
    Add-Check 'd1' 'staging database exists' 'FAIL' "No D1 database named '$StagingD1Name' in account $AccountId. Create it (dashboard step D2) and re-run."
    Complete-Report -ExitCode 1
  }
  $stagingD1Id = (& $idOf $mine[0]).ToLowerInvariant()
  if ($prodIds -contains $stagingD1Id) {
    Add-Check 'd1' 'staging id differs from every production id' 'FAIL' "Database id $stagingD1Id belongs to production. Refusing."
    Complete-Report -ExitCode 1
  }
  Add-Check 'd1' 'staging id differs from every production id' 'PASS' "$stagingD1Id vs $($prodIds.Count) production id(s)"
  $tomlArgs.D1Id = $stagingD1Id
  New-StagingWranglerToml @tomlArgs | Set-Content -LiteralPath (Join-Path $script:StagingDir 'wrangler.toml') -Encoding ASCII
}

$localFlag = [bool]$LocalRehearsal
$tables = Invoke-D1Sql -Sql "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name" -Local:$localFlag
if (-not $tables.Ok) { Add-Check 'd1' 'read staging schema' 'FAIL' (($tables.Raw.Err -split "`n" | Select-Object -Last 2) -join ' '); Complete-Report -ExitCode 1 }
$tableNames = @($tables.Rows | ForEach-Object { [string]$_.name })
$markerValue = $null
if ($tableNames -contains '_substriva_environment') {
  $mk = Invoke-D1Sql -Sql "SELECT value FROM _substriva_environment WHERE key = 'environment'" -Local:$localFlag
  if ($mk.Ok -and @($mk.Rows).Count -gt 0) { $markerValue = [string]@($mk.Rows)[0].value }
}
$class = Get-DatabaseClassification -Tables $tableNames -MarkerValue $markerValue
switch ($class) {
  'MARKED_STAGING' { Add-Check 'd1' 'environment marker' 'PASS' "marker = staging ($($tableNames.Count) tables)" }
  'FRESH' {
    if ($Mode -eq 'PLAN') { Add-Check 'd1' 'environment marker' 'WARN' 'empty database: -Apply will write the staging marker before any migration' }
    else {
      $markerSql = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'sql/environment_marker.sql') -Raw).Replace('__SUBSTRIVA_ENV__', 'staging').Replace('__SET_AT__', $Stamp).Replace('__SET_BY__', "Deploy-SubstrivaStaging.ps1 $env:USERNAME$env:USER")
      $markerFile = Join-Path $script:StagingDir 'environment_marker.sql'
      Set-Content -LiteralPath $markerFile -Value $markerSql -Encoding ASCII
      $a = @('d1', 'execute', $StagingD1Name, '--file', $markerFile, '--yes')
      if ($LocalRehearsal) { $a += @('--local', '--persist-to', (Join-Path $script:StagingDir '.wrangler/state')) } else { $a += '--remote' }
      $w = Invoke-Wrangler -Arguments $a
      $re = Invoke-D1Sql -Sql "SELECT value FROM _substriva_environment WHERE key = 'environment'" -Local:$localFlag
      if ($w.ExitCode -ne 0 -or -not $re.Ok -or @($re.Rows).Count -eq 0 -or [string]@($re.Rows)[0].value -ne 'staging') {
        Add-Check 'd1' 'write environment marker' 'FAIL' (($w.Err -split "`n" | Select-Object -Last 2) -join ' ')
        Complete-Report -ExitCode 1
      }
      Add-Check 'd1' 'write environment marker' 'PASS' 'empty database marked staging (immutable row)'
    }
  }
  'FOREIGN_MARKER' { Add-Check 'd1' 'environment marker' 'FAIL' "marker says '$markerValue', not staging. Refusing."; Complete-Report -ExitCode 1 }
  'UNMARKED_DATA' { Add-Check 'd1' 'environment marker' 'FAIL' "database has $($tableNames.Count) tables but no staging marker. It could be production. Refusing. Use a NEW empty database."; Complete-Report -ExitCode 1 }
}

# ======================================================================================== 6. build and tests
Write-Step '6. Build, lint, typecheck, tests'
foreach ($s in @(@('lint', 'run', 'lint'), @('typecheck', 'run', 'typecheck'))) {
  $r = Invoke-Native -File 'npm' -Arguments @($s[1], $s[2])
  if ($r.ExitCode -eq 0) { Add-Check 'build' $s[0] 'PASS' } else { Add-Check 'build' $s[0] 'FAIL' (($r.Out -split "`n" | Select-Object -Last 3) -join ' ') }
}
$vitestJson = Join-Path $script:StagingDir 'vitest.json'
$r = Invoke-Native -File 'npx' -Arguments @('vitest', 'run', '--pool=forks', '--maxWorkers=1', '--minWorkers=1', '--reporter=json', "--outputFile=$vitestJson")
$vt = $null
if (Test-Path -LiteralPath $vitestJson) { $vt = Get-Content -LiteralPath $vitestJson -Raw | ConvertFrom-Json }
if (-not $vt) { Add-Check 'tests' 'vitest' 'FAIL' 'no test report produced' }
else {
  $failed = @()
  foreach ($f in @($vt.testResults)) { foreach ($a in @($f.assertionResults)) { if ($a.status -eq 'failed') { $failed += [pscustomobject]@{ File = $f.name; Title = $a.fullName; Msg = (@($a.failureMessages) -join ' ') } } } }
  $ledger = Join-Path $RepoRoot 'data/quarantine/QUARANTINE_LEDGER.json'
  $known = @($failed | Where-Object { $_.Title -match 'keeps the quarantine ledger' -and $_.Msg -match 'QUARANTINE_LEDGER\.json' -and -not (Test-Path -LiteralPath $ledger) })
  $real = @($failed | Where-Object { $known -notcontains $_ })
  Add-Check 'tests' 'vitest' $(if ($real.Count -eq 0) { 'PASS' } else { 'FAIL' }) "$($vt.numPassedTests)/$($vt.numTotalTests) passed"
  foreach ($k in $known) { Add-Check 'tests' 'known baseline failure (reported, not hidden)' 'KNOWN' "$($k.Title): data/quarantine/QUARANTINE_LEDGER.json is absent from this tree (removed by sanitisation)" }
  foreach ($x in $real) { Add-Check 'tests' 'failing test' 'FAIL' $x.Title }
}
$py = $null
foreach ($c in @('python', 'python3', 'py')) { if (Get-Command $c -ErrorAction SilentlyContinue) { $py = $c; break } }
if ($py) {
  foreach ($t in @('tests/managed_identity_sql.py', 'tests/source_versions_sql.py', 'tests/sites_sql.py', 'tests/operator_work_log_sql.py')) {
    $r = Invoke-Native -File $py -Arguments @($t)
    if ($r.ExitCode -eq 0) { Add-Check 'tests' $t 'PASS' (($r.Out -split "`n" | Select-Object -Last 1) -join '') } else { Add-Check 'tests' $t 'FAIL' (($r.Out -split "`n" | Select-Object -Last 2) -join ' ') }
  }
} else { Add-Check 'tests' 'SQL migration suites' 'WARN' 'python not found; SQL suites not run here (they ran in the handoff transcript)' }
$r = Invoke-Native -File 'npm' -Arguments @('run', 'build')
if ($r.ExitCode -ne 0) { Add-Check 'build' 'vite build' 'FAIL' (($r.Out -split "`n" | Select-Object -Last 3) -join ' ') } else { Add-Check 'build' 'vite build' 'PASS' 'dist/ built (public site + /app workspace)' }
if (@($Checks | Where-Object { $_.Status -eq 'FAIL' }).Count -gt 0) { Write-Host 'Build or tests failed: stopping before any Cloudflare change.' -ForegroundColor Red; Complete-Report -ExitCode 1 }

# Staging copy of the build: identical code, plus staging-only headers (noindex everywhere) and robots.
Copy-Item -Recurse -Force -Path (Join-Path $RepoRoot 'dist') -Destination (Join-Path $script:StagingDir 'dist')
foreach ($d in @('functions', 'src', 'data', 'migrations', 'deploy')) { Copy-Item -Recurse -Force -Path (Join-Path $RepoRoot $d) -Destination (Join-Path $script:StagingDir $d) }
Copy-Item -Force -Path (Join-Path $RepoRoot 'package.json'), (Join-Path $RepoRoot 'tsconfig.json') -Destination $script:StagingDir
$nm = Join-Path $script:StagingDir 'node_modules'
if ($IsWin) { New-Item -ItemType Junction -Path $nm -Target (Join-Path $RepoRoot 'node_modules') | Out-Null }
else { New-Item -ItemType SymbolicLink -Path $nm -Target (Join-Path $RepoRoot 'node_modules') | Out-Null }
Add-Content -LiteralPath (Join-Path $script:StagingDir 'dist/_headers') -Value "`n# STAGING (added by Deploy-SubstrivaStaging.ps1)`n/*`n  X-Robots-Tag: noindex, nofollow`n" -Encoding ASCII
Set-Content -LiteralPath (Join-Path $script:StagingDir 'dist/robots.txt') -Value "User-agent: *`nDisallow: /`n" -Encoding ASCII
Add-Check 'build' 'staging copy' 'PASS' 'noindex on every path; robots.txt disallows all'

# ======================================================================================== 7. migrations
Write-Step '7. Migrations 0002-0010 (bootstrap chain) on the STAGING database'
$expected = @(Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'migrations') -Filter '*.sql' | Sort-Object Name | ForEach-Object { $_.Name })
$target = '--remote'
$persist = @()
if ($LocalRehearsal) { $target = '--local'; $persist = @('--persist-to', (Join-Path $script:StagingDir '.wrangler/state')) }
$ml = Invoke-Wrangler -Arguments (@('d1', 'migrations', 'list', $StagingD1Name, $target) + $persist)
$pending = @([regex]::Matches(($ml.Out + "`n" + $ml.Err), '\d{4}_[A-Za-z0-9_]+\.sql') | ForEach-Object { $_.Value } | Select-Object -Unique)
$pendingText = 'none pending'
if ($pending.Count) { $pendingText = "$($pending.Count) pending: $($pending -join ', ')" }
Add-Check 'migrations' 'pending list' $(if ($ml.ExitCode -eq 0) { 'PASS' } else { 'FAIL' }) $pendingText
if ($Mode -eq 'PLAN') {
  Add-Check 'migrations' 'apply' 'SKIP' 'plan mode: nothing applied'
} else {
  if (-not $LocalRehearsal -and $tableNames.Count -gt 1) {
    $bk = Join-Path $ReportDir "staging-d1-backup-$Stamp.sql"
    $e = Invoke-Wrangler -Arguments @('d1', 'export', $StagingD1Name, '--remote', '--output', $bk)
    Add-Check 'migrations' 'backup before migrate' $(if ($e.ExitCode -eq 0) { 'PASS' } else { 'WARN' }) $bk
    $tt = Invoke-Wrangler -Arguments @('d1', 'time-travel', 'info', $StagingD1Name, '--json')
    Add-Check 'migrations' 'time-travel bookmark' $(if ($tt.ExitCode -eq 0) { 'PASS' } else { 'WARN' }) (($tt.Out -replace '\s+', ' ').Trim())
  }
  $ap = Invoke-Wrangler -Arguments (@('d1', 'migrations', 'apply', $StagingD1Name, $target) + $persist)
  if ($ap.ExitCode -ne 0) { Add-Check 'migrations' 'apply' 'FAIL' (($ap.Err + ' ' + $ap.Out) -replace '\s+', ' ').Trim(); Complete-Report -ExitCode 1 }
  Add-Check 'migrations' 'apply' 'PASS' 'wrangler d1 migrations apply completed'
}
if ($Mode -ne 'PLAN') {
  $applied = Invoke-D1Sql -Sql 'SELECT name FROM d1_migrations ORDER BY id' -Local:$localFlag
  $names = @($applied.Rows | ForEach-Object { [string]$_.name })
  $missing = @($expected | Where-Object { $names -notcontains $_ })
  Add-Check 'migrations' 'all bootstrap migrations recorded' $(if ($missing.Count -eq 0) { 'PASS' } else { 'FAIL' }) $(if ($missing.Count) { "missing: $($missing -join ', ')" } else { "$($names.Count) recorded, last $($names[-1])" })
  $t0010 = Invoke-D1Sql -Sql "SELECT COUNT(*) AS n FROM sqlite_master WHERE type IN ('table','view') AND name IN ('org_workspaces','org_allowed_hosts','org_imagery_sources','org_gis_connections','org_site_feature_links','active_imagery_sources','active_gis_connections')" -Local:$localFlag
  $c0010 = Invoke-D1Sql -Sql "SELECT COUNT(*) AS n FROM pragma_table_info('site_geometries') WHERE name IN ('storage_crs','horizontal_datum','source_crs','transform_method','transform_grid','geometry_sha256')" -Local:$localFlag
  $ok0010 = ($t0010.Ok -and [int]@($t0010.Rows)[0].n -eq 7 -and $c0010.Ok -and [int]@($c0010.Rows)[0].n -eq 6)
  Add-Check 'migrations' 'migration 0010 present (7 objects + 6 CRS columns)' $(if ($ok0010) { 'PASS' } else { 'FAIL' }) ''
  $fk = Invoke-D1Sql -Sql 'PRAGMA foreign_key_check' -Local:$localFlag
  Add-Check 'migrations' 'foreign key check' $(if ($fk.Ok -and @($fk.Rows).Count -eq 0) { 'PASS' } else { 'WARN' }) "$(@($fk.Rows).Count) violation row(s)"
  if ($PilotSqlFile) {
    $ps = Resolve-Path -LiteralPath $PilotSqlFile
    $a = @('d1', 'execute', $StagingD1Name, '--file', $ps.Path, '--yes', $target) + $persist
    $pr = Invoke-Wrangler -Arguments $a
    Add-Check 'pilot' 'apply pilot provisioning SQL' $(if ($pr.ExitCode -eq 0) { 'PASS' } else { 'FAIL' }) $ps.Path
  }
}

# ======================================================================================== 8. Pages project and secrets
Write-Step '8. Pages project, bindings and secrets'
$secretNamesNeeded = @(Get-RequiredSecretNames)
if ($PilotSqlFile) {
  $refs = [regex]::Matches((Get-Content -LiteralPath $PilotSqlFile -Raw), "'(ORGSECRET_[A-Z0-9_]+__[A-Z0-9_]+)'") | ForEach-Object { $_.Groups[1].Value }
  $secretNamesNeeded += @($refs | Select-Object -Unique)
}
if ($LocalRehearsal) {
  Add-Check 'pages' 'project' 'SKIP' 'local rehearsal'
  # Local-only values: a syntactically valid, non-existent Access team, so every authenticated path fails closed.
  $devVars = @('ACCESS_TEAM_DOMAIN=https://substriva-local-rehearsal.cloudflareaccess.com', ('ACCESS_AUD=' + ('0' * 64)))
} else {
  $pl = Invoke-Wrangler -Arguments @('pages', 'project', 'list', '--json') -NoConfig
  $projects = @(Get-JsonFromOutput $pl.Out)
  $projectNames = @($projects | ForEach-Object { if ($_.PSObject.Properties.Name -contains 'Project Name') { $_.'Project Name' } elseif ($_.PSObject.Properties.Name -contains 'name') { $_.name } })
  if ($projectNames -notcontains $PagesProject) {
    if ($Mode -eq 'APPLY') {
      $pc = Invoke-Wrangler -Arguments @('pages', 'project', 'create', $PagesProject, '--production-branch', 'main') -NoConfig
      Add-Check 'pages' "create project $PagesProject" $(if ($pc.ExitCode -eq 0) { 'PASS' } else { 'FAIL' }) (($pc.Err -split "`n" | Select-Object -Last 1) -join '')
    } else { Add-Check 'pages' 'project exists' 'WARN' "$PagesProject does not exist yet; -Apply creates it (separate from production)" }
  } else { Add-Check 'pages' 'project exists' 'PASS' $PagesProject }
  if ($Mode -eq 'APPLY') {
    foreach ($pair in @(@('ACCESS_TEAM_DOMAIN', $AccessTeamDomain), @('ACCESS_AUD', $AccessAud))) {
      if ($pair[1]) {
        $sp = Invoke-Wrangler -Arguments @('pages', 'secret', 'put', $pair[0], '--project-name', $PagesProject) -StdIn $pair[1].TrimEnd('/') -NoConfig
        Add-Check 'secrets' "set $($pair[0])" $(if ($sp.ExitCode -eq 0) { 'PASS' } else { 'FAIL' }) 'value not printed'
      }
    }
  }
  $sl = Invoke-Wrangler -Arguments @('pages', 'secret', 'list', '--project-name', $PagesProject) -NoConfig
  $have = Get-SecretNamesFromList ($sl.Out + "`n" + $sl.Err)
  foreach ($n in $secretNamesNeeded) {
    if ($have -contains $n) { Add-Check 'secrets' $n 'PASS' 'present (value never read)' }
    elseif ($Mode -eq 'PLAN') { Add-Check 'secrets' $n 'WARN' 'not set yet: pass -AccessTeamDomain/-AccessAud with -Apply, or wrangler pages secret put (ORGSECRET_* values come from the council/provider)' }
    else { Add-Check 'secrets' $n 'FAIL' "missing on $PagesProject" }
  }
  $vite = @($have | Where-Object { $_ -like 'VITE_*' })
  Add-Check 'secrets' 'no VITE_* secrets (VITE_* is shipped to browsers)' $(if ($vite.Count -eq 0) { 'PASS' } else { 'FAIL' }) ($vite -join ', ')
}

# ======================================================================================== 9. deploy
Write-Step '9. Deploy'
if ($Mode -eq 'PLAN') {
  Add-Check 'deploy' 'pages deploy' 'SKIP' 'plan mode: nothing deployed'
  Complete-Report -ExitCode 0
}
$devProc = $null
if ($LocalRehearsal) {
  $devArgs = @('pages', 'dev', 'dist', '--port', [string]$LocalPort, '--ip', '127.0.0.1', '--persist-to', (Join-Path $script:StagingDir '.wrangler/state'))
  # Local-only secrets go in .dev.vars (wrangler pages dev ignores --binding when a config file is present).
  Set-Content -LiteralPath (Join-Path $script:StagingDir '.dev.vars') -Value ($devVars -join "`n") -Encoding ASCII
  $logOut = Join-Path $script:StagingDir 'pages-dev.out.log'; $logErr = Join-Path $script:StagingDir 'pages-dev.err.log'
  foreach ($k in $script:WranglerEnv.Keys) { [Environment]::SetEnvironmentVariable($k, $script:WranglerEnv[$k]) }
  $devProc = Start-Process -FilePath $script:Wrangler -ArgumentList $devArgs -WorkingDirectory $script:StagingDir -PassThru -NoNewWindow -RedirectStandardOutput $logOut -RedirectStandardError $logErr
  $script:DeploymentUrl = "http://127.0.0.1:$LocalPort"
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) { Start-Sleep -Seconds 1; $p = Invoke-Probe "$($script:DeploymentUrl)/"; if ($p.Ok -and $p.Status -gt 0) { $up = $true } }
  Add-Check 'deploy' 'wrangler pages dev (local runtime, staging config)' $(if ($up) { 'PASS' } else { 'FAIL' }) $script:DeploymentUrl
} else {
  $dp = Invoke-Wrangler -Arguments @('pages', 'deploy', 'dist', '--project-name', $PagesProject, '--branch', 'main', '--commit-hash', $gitSha, '--commit-message', "Substriva staging $BuildRef", '--commit-dirty=true') -NoConfig
  $script:DeploymentUrl = Get-DeploymentUrlFromOutput -Text ($dp.Out + "`n" + $dp.Err) -ProjectName $PagesProject
  if ($dp.ExitCode -ne 0 -or -not $script:DeploymentUrl) { Add-Check 'deploy' 'pages deploy' 'FAIL' ((($dp.Err + ' ' + $dp.Out) -replace '\s+', ' ').Trim()); Complete-Report -ExitCode 1 }
  Add-Check 'deploy' 'pages deploy' 'PASS' $script:DeploymentUrl
  Start-Sleep -Seconds 8
}

# ======================================================================================== 10. post-deploy probes
Write-Step '10. Post-deploy verification'
$d = $script:DeploymentUrl
$p = Invoke-Probe "$d/"
Add-Check 'public site' 'home page served' $(if ($p.Status -eq 200 -and $p.Body -match 'Substriva') { 'PASS' } else { 'FAIL' }) "HTTP $($p.Status) $($p.Error)"
$p = Invoke-Probe "$d/api/sources"
Add-Check 'public site' '/api/sources from the STAGING registry' $(if ($p.Status -eq 200) { 'PASS' } else { 'FAIL' }) "HTTP $($p.Status)"
$p = Invoke-Probe "$d/robots.txt"
Add-Check 'public site' 'staging robots.txt disallows all' $(if ($p.Body -match 'Disallow: /') { 'PASS' } else { 'WARN' }) ''
$p = Invoke-Probe "$d/api/institution/health"
$h = Get-JsonFromOutput $p.Body
if ($p.Status -eq 200 -and $h) {
  $envName = Get-JsonProp $h 'environment'
  Add-Check 'runtime' 'environment = staging' $(if ($envName -eq 'staging') { 'PASS' } else { 'FAIL' }) ([string]$envName)
  $markerState = Get-JsonProp $h 'checks.environment_marker'
  Add-Check 'runtime' 'D1 bound and marker OK' $(if ((Get-JsonProp $h 'checks.partners_db_bound') -and $markerState -eq 'OK') { 'PASS' } else { 'FAIL' }) ([string]$markerState)
  Add-Check 'runtime' 'Access configuration present' $(if (Get-JsonProp $h 'checks.access_configured') { 'PASS' } else { 'FAIL' }) 'ACCESS_TEAM_DOMAIN + ACCESS_AUD (values not exposed)'
  $rlOk = $true
  $rlText = @()
  foreach ($k in @('read', 'write', 'tile', 'community_evidence')) { $v = [bool](Get-JsonProp $h "checks.rate_limiters.$k"); $rlText += "$k=$v"; if (-not $v) { $rlOk = $false } }
  Add-Check 'runtime' 'four rate-limit bindings present' $(if ($rlOk) { 'PASS' } else { 'FAIL' }) ($rlText -join ' ')
  Add-Check 'runtime' 'health.ready' $(if (Get-JsonProp $h 'ready') { 'PASS' } else { 'FAIL' }) ([string](Get-JsonProp $h 'build_ref'))
} else { Add-Check 'runtime' '/api/institution/health' 'FAIL' "HTTP $($p.Status) $($p.Error)" }
$p = Invoke-Probe "$d/api/institution/me"
$pj = Get-JsonFromOutput $p.Body
Add-Check 'fail-closed' 'API without Access token -> 401' $(if ($p.Status -eq 401 -and (Get-JsonProp $pj 'error') -eq 'ACCESS_TOKEN_MISSING') { 'PASS' } else { 'FAIL' }) "HTTP $($p.Status) $(Get-JsonProp $pj 'error')"
$p = Invoke-Probe "$d/api/institution/me" -Headers @{ 'cf-access-jwt-assertion' = 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImZvcmdlZCJ9.eyJzdWIiOiJ4In0.c2ln' }
$fj = Get-JsonFromOutput $p.Body
$forgedOk = ($p.Status -eq 401)
$forgedNote = "HTTP $($p.Status) $(Get-JsonProp $fj 'error')"
# Locally the rehearsal team domain does not exist, so the key fetch fails and the code refuses with 503 instead.
if ($LocalRehearsal -and $p.Status -eq 503 -and (Get-JsonProp $fj 'error') -eq 'ACCESS_JWKS_UNAVAILABLE') { $forgedOk = $true; $forgedNote += ' (local: Access keys unreachable by design; still refused)' }
Add-Check 'fail-closed' 'API with forged token refused' $(if ($forgedOk) { 'PASS' } else { 'FAIL' }) $forgedNote
$p = Invoke-Probe "$d/app"
Add-Check 'fail-closed' '/app without Access -> 403, shell not served' $(if ($p.Status -eq 403 -and $p.Body -notmatch 'id="root"') { 'PASS' } else { 'FAIL' }) "HTTP $($p.Status)"
$p = Invoke-Probe "$d/app/"
Add-Check 'fail-closed' '/app/ without Access -> 403' $(if ($p.Status -eq 403) { 'PASS' } else { 'FAIL' }) "HTTP $($p.Status)"
$p = Invoke-Probe "$d/api/community-evidence" -Method 'POST' -Body '{}'
Add-Check 'fail-closed' 'community evidence: cross-origin POST refused before body read' $(if ($p.Status -eq 403 -or $p.Status -eq 503) { 'PASS' } else { 'FAIL' }) "HTTP $($p.Status) (503 = media storage not bound on staging, by design)"
$p = Invoke-Probe "$d/api/institution/workspace" -Method 'POST' -Headers @{ Origin = 'https://evil.example' } -Body '{}'
Add-Check 'fail-closed' 'cross-origin API write refused' $(if ($p.Status -eq 403) { 'PASS' } else { 'FAIL' }) "HTTP $($p.Status)"

if ($LocalRehearsal) {
  Add-Check 'access' 'staging hostname behind Access' 'SKIP' 'local rehearsal: verify on the real staging hostname with -Apply'
  if ($devProc) {
    # Stop the local dev server and its workerd children (process tree), on Windows and elsewhere.
    if ($IsWin) { & taskkill /PID $devProc.Id /T /F 2>$null | Out-Null }
    else { & pkill -f "pages dev dist --port $LocalPort" 2>$null; & pkill -f "socket-addr=entry=127.0.0.1:$LocalPort" 2>$null }
    try { Stop-Process -Id $devProc.Id -Force -ErrorAction SilentlyContinue } catch { Write-Verbose 'already stopped' }
  }
} else {
  foreach ($path in @('/app', '/api/institution/me', '/')) {
    $p = Invoke-Probe "https://$StagingHostname$path"
    $toAccess = ($p.Status -in 302, 303, 307) -and ($p.Location -match '\.cloudflareaccess\.com/')
    if (-not $p.Ok) { Add-Check 'access' "https://$StagingHostname$path" 'FAIL' "not reachable: $($p.Error). Attach the custom domain (dashboard step P3) and wait for DNS/TLS." }
    elseif ($toAccess) { Add-Check 'access' "$path redirects to Cloudflare Access login" 'PASS' ($p.Location -replace '\?.*$', '?...') }
    else { Add-Check 'access' "$path redirects to Cloudflare Access login" 'FAIL' "HTTP $($p.Status): Access application does not cover the staging hostname (dashboard step A2)." }
  }
}
Complete-Report -ExitCode 0
