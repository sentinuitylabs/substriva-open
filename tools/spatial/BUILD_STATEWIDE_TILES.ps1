# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
<#
.SYNOPSIS
  Build the statewide Victoria public-land vector-tile archive (PMTiles) from PLM25 Generalised,
  deterministically, with provenance. Runs in a CANDIDATE checkout only. Never deploys.

.DESCRIPTION
  1. Refuses to run inside the production checkout path.
  2. Installs the pinned, pure-Python tile toolchain into a local venv (.venv-tiles).
  3. Uses data/spatial/raw/plm25_generalised.json if it matches its fetch record; otherwise fetches it.
  4. Builds public/atlas/tiles/victoria_public_land.pmtiles (z5-11, 256 KB per-tile budget, 24 MB archive budget: under the Pages 25 MiB per-file limit).
  5. Rebuilds it in memory and fails unless it is byte-identical (-Check).
  6. Rebuilds public/atlas/levels (the 4 MB GeoJSON guardrail is unchanged; Victoria becomes READY / STATEWIDE_TILED).
  Expected on a typical laptop: about 5-10 minutes; archive around 15-25 MB.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File tools\spatial\BUILD_STATEWIDE_TILES.ps1 -Candidate C:\work\substriva-candidate
#>
param(
  [Parameter(Mandatory = $true)][string]$Candidate,
  [string]$Production = 'C:\Users\Polar\Desktop\Substriva\substriva',
  [int]$MinZoom = 5,
  [int]$MaxZoom = 11
)
$ErrorActionPreference = 'Stop'
function Step($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "REFUSED: $m" -ForegroundColor Red; exit 1 }

$cand = (Resolve-Path $Candidate).Path.TrimEnd('\')
if (Test-Path $Production) {
  $prod = (Resolve-Path $Production).Path.TrimEnd('\')
  if ($cand -ieq $prod) { Fail "this script builds tiles in a candidate checkout, never in production ($prod)." }
}
Set-Location $cand
if (-not (Test-Path 'tools\spatial\build_tiles.py')) { Fail "$cand is not a Substriva candidate checkout (tools\spatial\build_tiles.py missing)." }

Step 'Python toolchain (.venv-tiles, pinned)'
if (-not (Test-Path '.venv-tiles\Scripts\python.exe')) { python -m venv .venv-tiles; if ($LASTEXITCODE) { Fail 'python -m venv failed' } }
$py = Join-Path $cand '.venv-tiles\Scripts\python.exe'
& $py -m pip install --quiet --disable-pip-version-check -r tools\spatial\requirements-tiles.txt
if ($LASTEXITCODE) { Fail 'pip install of pinned tile toolchain failed' }

Step 'PLM25 Generalised source'
$raw = 'data\spatial\raw\plm25_generalised.json'; $rec = 'data\spatial\fetch_records\plm25_generalised.json'
$ok = $false
if ((Test-Path $raw) -and (Test-Path $rec)) {
  $want = (Get-Content $rec -Raw | ConvertFrom-Json).raw_sha256
  $have = (Get-FileHash $raw -Algorithm SHA256).Hash.ToLower()
  $ok = ($want -eq $have)
  if (-not $ok) { Write-Host "raw file does not match its fetch record; refetching" -ForegroundColor Yellow }
}
if (-not $ok) { & $py tools\spatial\fetch_sources.py --only plm25_generalised; if ($LASTEXITCODE) { Fail 'fetch of plm25_generalised failed' } }

Step "Build tiles z$MinZoom-$MaxZoom"
& $py tools\spatial\build_tiles.py --source plm25_generalised --name victoria_public_land --minzoom $MinZoom --maxzoom $MaxZoom
if ($LASTEXITCODE) { Fail 'tile build refused (see message above). Do not raise budgets; lower -MaxZoom or report.' }

Step 'Reproducibility check'
& $py tools\spatial\build_tiles.py --source plm25_generalised --name victoria_public_land --minzoom $MinZoom --maxzoom $MaxZoom --check
if ($LASTEXITCODE) { Fail 'tile archive is not byte-reproducible' }

Step 'Rebuild levels (guardrail unchanged)'
& $py tools\spatial\build_spatial.py; if ($LASTEXITCODE) { Fail 'build_spatial refused' }
& $py tools\spatial\build_spatial.py --check; if ($LASTEXITCODE) { Fail 'levels not reproducible' }

$m = Get-Content 'public\atlas\levels\manifest.json' -Raw | ConvertFrom-Json
$vic = $m.levels | Where-Object { $_.level -eq 'victoria' }
$t = Get-Content 'public\atlas\tiles\manifest.json' -Raw | ConvertFrom-Json
$a = $t.archives | Where-Object { $_.name -eq 'victoria_public_land' }
Write-Host "`nVictoria level: $($vic.status) / $($vic.coverage)"
Write-Host ("Archive: {0:N1} MB, {1} tiles, largest tile {2} B, sha256 {3}" -f ($a.bytes / 1MB), $a.tile_count, $a.largest_tile_bytes, $a.sha256)
if ($vic.status -ne 'READY' -or $vic.coverage -ne 'STATEWIDE_TILED') { Fail 'Victoria level did not become READY / STATEWIDE_TILED' }
Write-Host "`nPASS. Commit public/atlas/tiles/* , public/atlas/levels/* and data/spatial/fetch_records/plm25_generalised.json in the candidate branch. Nothing was deployed." -ForegroundColor Green
