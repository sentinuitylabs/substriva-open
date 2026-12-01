# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
#Requires -Version 5.1
<#
  Substriva staging deployment helpers. Pure functions (validation, guards, config generation, parsing) are
  separated from the Cloudflare calls so they can be tested without an account:
    pwsh -File deploy/staging/tests/Test-SubstrivaStaging.ps1
  Compatible with Windows PowerShell 5.1 and PowerShell 7. ASCII only.
#>
Set-StrictMode -Version 2.0

# ----------------------------------------------------------------------------------------- naming convention
# Recommended (see deploy/staging/STAGING_NAMING_AND_DASHBOARD_STEPS.md):
#   hostname      staging.<production apex>          e.g. staging.substriva.com.au
#   D1 database   substriva-partners-staging
#   Pages project substriva-staging
# Enforced here: every staging identifier must say "staging", and must never equal a production identifier.

$script:HostnamePattern = '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
$script:D1NamePattern = '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
$script:ProjectPattern = '^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$'

function Test-StagingHostname {
  param([string]$Hostname, [string[]]$ProductionHostnames = @())
  $errors = @()
  if ([string]::IsNullOrWhiteSpace($Hostname)) { return @('StagingHostname is required (not decided yet? see STAGING_NAMING_AND_DASHBOARD_STEPS.md).') }
  $h = $Hostname.Trim()
  if ($h -cne $h.ToLowerInvariant()) { $errors += 'StagingHostname must be lower case.' }
  if ($h -match '^https?://' -or $h.Contains('/')) { $errors += 'StagingHostname must be a bare hostname (no scheme or path), e.g. staging.example.com.au.' }
  elseif ($h -notmatch $script:HostnamePattern) { $errors += "StagingHostname '$h' is not a valid DNS hostname." }
  if ($h -match '\.(pages|workers)\.dev$') { $errors += 'StagingHostname must be a custom hostname on a Cloudflare zone you control (Access cannot be attached to a *.pages.dev production alias the same way).' }
  $first = ($h -split '\.')[0]
  if ($first -notmatch 'staging') { $errors += "The first label of StagingHostname must contain 'staging' (got '$first'), so it can never be mistaken for production." }
  foreach ($p in $ProductionHostnames) { if ($p -and $h -eq $p.Trim().ToLowerInvariant()) { $errors += "StagingHostname equals production hostname '$p'." } }
  return $errors
}

function Test-StagingD1Name {
  param([string]$Name, [string[]]$ProductionD1Names = @())
  $errors = @()
  if ([string]::IsNullOrWhiteSpace($Name)) { return @('StagingD1Name is required (not decided yet? see STAGING_NAMING_AND_DASHBOARD_STEPS.md).') }
  $n = $Name.Trim()
  if ($n -notmatch $script:D1NamePattern) { $errors += "StagingD1Name '$n' is not a valid D1 database name (lower case letters, digits, hyphens)." }
  if ($n -notmatch 'staging') { $errors += "StagingD1Name must contain 'staging' (recommended: substriva-partners-staging)." }
  foreach ($p in $ProductionD1Names) { if ($p -and $n -eq $p.Trim()) { $errors += "StagingD1Name '$n' is a PRODUCTION database name. Refusing." } }
  return $errors
}

function Test-StagingProjectName {
  param([string]$Name, [string[]]$ProductionProjects = @())
  $errors = @()
  if ([string]::IsNullOrWhiteSpace($Name)) { return @('PagesProject is required.') }
  if ($Name -notmatch $script:ProjectPattern) { $errors += "PagesProject '$Name' is not a valid Pages project name." }
  if ($Name -notmatch 'staging') { $errors += "PagesProject must contain 'staging' (recommended: substriva-staging)." }
  foreach ($p in $ProductionProjects) { if ($p -and $Name -eq $p) { $errors += "PagesProject '$Name' is the PRODUCTION Pages project. Refusing." } }
  return $errors
}

function Test-AccessTeamDomain {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return @() }
  if ($Value.TrimEnd('/') -notmatch '^https://[a-z0-9-]+\.cloudflareaccess\.com$') { return @("AccessTeamDomain must look like https://<team>.cloudflareaccess.com (got '$Value').") }
  return @()
}

function Test-AccessAud {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return @() }
  if ($Value -notmatch '^[a-f0-9]{64}$') { return @('AccessAud must be the 64-character hexadecimal Application Audience (AUD) Tag of the STAGING Access application.') }
  return @()
}

# ----------------------------------------------------------------------------------------- production identifiers
<#
  Reads every D1 database_name / database_id and every Pages project name declared in the repository's
  wrangler*.toml files (root, services/**, workers/**). These are PRODUCTION identifiers by construction:
  staging configuration is generated, never committed.
#>
function Get-ProductionIdentifiers {
  param([string]$RepoRoot)
  $names = New-Object System.Collections.Generic.List[string]
  $ids = New-Object System.Collections.Generic.List[string]
  $projects = New-Object System.Collections.Generic.List[string]
  $files = Get-ChildItem -Path $RepoRoot -Recurse -File -Include 'wrangler*.toml' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '[\\/](node_modules|\.wrangler|\.staging|dist)[\\/]' }
  foreach ($f in $files) {
    $text = Get-Content -LiteralPath $f.FullName -Raw
    foreach ($m in [regex]::Matches($text, '(?m)^\s*database_name\s*=\s*"([^"]+)"')) { $names.Add($m.Groups[1].Value) }
    foreach ($m in [regex]::Matches($text, '(?m)^\s*database_id\s*=\s*"([^"]+)"')) {
      $v = $m.Groups[1].Value
      if ($v -match '^[0-9a-fA-F-]{32,36}$') { $ids.Add($v.ToLowerInvariant()) }
    }
    if ($f.Name -eq 'wrangler.toml' -and $f.DirectoryName -eq (Resolve-Path $RepoRoot).Path) {
      $m = [regex]::Match($text, '(?m)^\s*name\s*=\s*"([^"]+)"')
      if ($m.Success) { $projects.Add($m.Groups[1].Value) }
    }
  }
  return [pscustomobject]@{
    D1Names  = @($names | Select-Object -Unique)
    D1Ids    = @($ids | Select-Object -Unique)
    Projects = @($projects | Select-Object -Unique)
    Files    = @($files | ForEach-Object { $_.FullName })
  }
}

# ----------------------------------------------------------------------------------------- database classification
<#
  Decides whether a database may be used as STAGING, from a list of its table names and its marker value.
    MARKED_STAGING  marker = 'staging'                    -> use
    FRESH           no marker, no Substriva/user tables   -> may be marked (Apply) then migrated
    FOREIGN_MARKER  marker present with another value     -> refuse
    UNMARKED_DATA   no marker but has tables              -> refuse (it could be production)
#>
function Get-DatabaseClassification {
  param([string[]]$Tables, [string]$MarkerValue)
  $user = @($Tables | Where-Object { $_ -and $_ -notmatch '^(sqlite_|_cf_|d1_migrations$|_substriva_environment$)' })
  if ($MarkerValue) {
    if ($MarkerValue -eq 'staging') { return 'MARKED_STAGING' }
    return 'FOREIGN_MARKER'
  }
  if ($user.Count -eq 0) { return 'FRESH' }
  return 'UNMARKED_DATA'
}

# ----------------------------------------------------------------------------------------- generated config
function ConvertTo-TomlString { param([string]$Value) return '"' + ($Value -replace '\\', '\\' -replace '"', '\"') + '"' }

<#
  The ONLY Wrangler configuration the staging script ever uses. Every binding points at staging resources.
  PARTNERS_DB and COMMUNITY_EVIDENCE_DB share the one staging database: the bootstrap migration chain
  (migrations/0002-0010) creates both schemas in one database. CORRECTIONS_DB is deliberately not bound
  (the route then returns 503, as it does in production today).
#>
function New-StagingWranglerToml {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectName,
    [Parameter(Mandatory = $true)][string]$D1Name,
    [Parameter(Mandatory = $true)][string]$D1Id,
    [Parameter(Mandatory = $true)][string]$BuildRef,
    [Parameter(Mandatory = $true)][string]$CompatibilityDate,
    [Parameter(Mandatory = $true)][int]$RateLimitNamespaceBase,
    [string]$R2Bucket,
    [string]$MigrationsDir = 'migrations',
    [hashtable]$Limits
  )
  if (-not $Limits) { $Limits = Get-StagingRateLimits }
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add('# GENERATED by deploy/staging/Deploy-SubstrivaStaging.ps1 - STAGING ONLY. Do not commit. Do not copy to production.')
  $lines.Add("name = $(ConvertTo-TomlString $ProjectName)")
  $lines.Add('pages_build_output_dir = "dist"')
  $lines.Add("compatibility_date = $(ConvertTo-TomlString $CompatibilityDate)")
  $lines.Add('')
  $lines.Add('[vars]')
  $lines.Add('SUBSTRIVA_ENV = "staging"')
  $lines.Add('RATE_LIMITS_REQUIRED = "true"')
  $lines.Add("BUILD_REF = $(ConvertTo-TomlString $BuildRef)")
  $lines.Add('')
  foreach ($binding in @('PARTNERS_DB', 'COMMUNITY_EVIDENCE_DB')) {
    $lines.Add('[[d1_databases]]')
    $lines.Add("binding = $(ConvertTo-TomlString $binding)")
    $lines.Add("database_name = $(ConvertTo-TomlString $D1Name)")
    $lines.Add("database_id = $(ConvertTo-TomlString $D1Id)")
    $lines.Add("migrations_dir = $(ConvertTo-TomlString $MigrationsDir)")
    $lines.Add('')
  }
  if ($R2Bucket) {
    $lines.Add('[[r2_buckets]]')
    $lines.Add('binding = "COMMUNITY_MEDIA"')
    $lines.Add("bucket_name = $(ConvertTo-TomlString $R2Bucket)")
    $lines.Add('')
  }
  $i = 0
  foreach ($name in @('RL_INSTITUTION_READ', 'RL_INSTITUTION_WRITE', 'RL_IMAGERY_TILES', 'RL_COMMUNITY_EVIDENCE')) {
    $l = $Limits[$name]
    $lines.Add('[[ratelimits]]')
    $lines.Add("name = $(ConvertTo-TomlString $name)")
    $lines.Add("namespace_id = $(ConvertTo-TomlString ([string]($RateLimitNamespaceBase + $i)))")
    $lines.Add('  [ratelimits.simple]')
    $lines.Add("  limit = $($l.Limit)")
    $lines.Add("  period = $($l.Period)")
    $lines.Add('')
    $i++
  }
  return ($lines -join "`n")
}

<#
  Initial staging thresholds come from deploy/staging/rate-limits.json (also used by the browser acceptance
  harness, so the UI is tested under exactly these limits). Rationale: deploy/staging/WAF_RATE_LIMIT_SETUP.md.
#>
function Get-StagingRateLimits {
  $json = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'rate-limits.json') -Raw | ConvertFrom-Json
  $out = @{}
  foreach ($name in @('RL_INSTITUTION_READ', 'RL_INSTITUTION_WRITE', 'RL_IMAGERY_TILES', 'RL_COMMUNITY_EVIDENCE')) {
    $entry = $json.$name
    if ($null -eq $entry -or @(10, 60) -notcontains [int]$entry.period -or [int]$entry.limit -lt 1) { throw "rate-limits.json: invalid entry for $name" }
    $out[$name] = @{ Limit = [int]$entry.limit; Period = [int]$entry.period }
  }
  return $out
}

function Get-RequiredSecretNames { return @('ACCESS_TEAM_DOMAIN', 'ACCESS_AUD') }

# ----------------------------------------------------------------------------------------- parsing wrangler output
function Get-JsonFromOutput {
  param([string]$Text)
  if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
  $start = $Text.IndexOfAny([char[]]@('[', '{'))
  if ($start -lt 0) { return $null }
  try { return ($Text.Substring($start) | ConvertFrom-Json) } catch { return $null }
}

function Get-SecretNamesFromList {
  param([string]$Text)
  $names = @()
  foreach ($m in [regex]::Matches([string]$Text, '(?m)^\s*-\s*([A-Za-z0-9_]+)\s*:')) { $names += $m.Groups[1].Value }
  return $names
}

function Get-DeploymentUrlFromOutput {
  param([string]$Text, [string]$ProjectName)
  $m = [regex]::Match([string]$Text, "https://[a-z0-9-]+\.$([regex]::Escape($ProjectName))\.pages\.dev")
  if ($m.Success) { return $m.Value }
  return $null
}

function Get-D1Rows {
  param($Json)
  if ($null -eq $Json) { return @() }
  $first = @($Json)[0]
  if ($null -eq $first) { return @() }
  if ($first.PSObject.Properties.Name -contains 'results') { return @($first.results) }
  return @()
}

<# Safe property read for parsed JSON under Set-StrictMode (a missing property returns $null instead of throwing). #>
function Get-JsonProp {
  param($Object, [string]$Path)
  $cur = $Object
  foreach ($part in ($Path -split '\.')) {
    if ($null -eq $cur) { return $null }
    if ($cur.PSObject.Properties.Name -notcontains $part) { return $null }
    $cur = $cur.$part
  }
  return $cur
}

Export-ModuleMember -Function *
