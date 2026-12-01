# Alignment / CRS acceptance procedure: with the council GIS officer

**Purpose:** to agree, on one reserve, that what Substriva draws is the council's geometry in the right place, and to
write down any discrepancy rather than correct it. It takes about 60 minutes, with the officer at a desk running
ArcGIS Pro (or their usual GIS) and you running Substriva staging.

**What this procedure can and cannot establish.** It can show that Substriva reproduces the council's coordinates
(to millimetres), how the datum was handled, and how the council's geometry sits on the council's imagery at native
resolution. It cannot make either source more accurate than its own stated accuracy. **Do not claim centimetre or
bed-level accuracy** unless the council's capture method (for example a GNSS or survey capture of the beds) and the
imagery's stated positional accuracy both support it, and the officer agrees in section E of the report.

## Before the session

1. The layer is connected in staging `/app` (Your GIS shows its source CRS and transformation).
2. Choose **5 control features** on the reserve with the officer:
   - 3 garden beds with sharp corners
   - 1 linear edge (path or kerb)
   - 1 feature away from the others, for spread
   - Note their OBJECTIDs.
3. Copy the report template, `docs/pilot/ALIGNMENT_ACCEPTANCE_REPORT_TEMPLATE.md`.

## A. Numeric check (5 minutes, run by you)

From the repository root (read-only GET requests straight to the council layer):

```powershell
# public layer
npm run alignment:check -- --layer https://<council gis>/arcgis/rest/services/<...>/FeatureServer/<n> --ids <id1>,<id2>,<id3>,<id4>,<id5> --tolerance-m 0.05
# secured layer: put the token in an environment variable for this window only (never in the command line or a file)
$env:COUNCIL_GIS_TOKEN = Read-Host 'Council GIS token'      # lives only in this PowerShell window
npm run alignment:check -- --layer <...> --ids <...> --token-env COUNCIL_GIS_TOKEN
Remove-Item Env:COUNCIL_GIS_TOKEN
```

Optionally, add `--workspace <file>` with the features JSON the workspace loaded (browser developer tools > Network >
`…/features?bbox=…` > Save response). That compares what the officer will see in Substriva with the source.

The tool writes `deploy/staging/out/alignment/alignment-<time>.md|csv|json` with, per feature, the maximum and mean
vertex separation for:

| Comparison | Meaning | Expected |
| --- | --- | --- |
| **P vs I** | Substriva's stored geometry against an independent conversion of the council's native coordinates (independent Transverse Mercator, checked against the GDA published example to 0.1 mm) | mm |
| **S vs P** | The council server's own GDA2020 output against Substriva's | GDA2020 source: mm. GDA94 source: see below |
| **W vs P** | What the workspace drew against the source | mm |

**GDA94 sources.** Substriva applies EPSG:8048 (conformal). A council server may apply a different transformation, a
distortion grid, or none at all. **S vs P** then shows the disagreement in metres: about 1.5 m means the server applied
no datum shift; centimetres to decimetres can mean a grid versus conformal difference. Do not average and do not pick
silently. Record the difference in section B and decide with the officer which is authoritative for the council.
EPSG:8048 does not model local GDA94 network distortion (NSW reports up to 0.3 m).

**Unknown or unsupported CRS.** The tool and Substriva refuse it and say so. A VicGrid (EPSG:7899/3111) source
cannot be projected independently by this tool. That comparison reads NOT CHECKED and must not be recorded as a pass.

## B. Source geometry and transformation (10 minutes, with the officer)

For each control feature, the officer reads the vertex coordinates in ArcGIS Pro in the layer's native CRS. You read
the same feature in Substriva. Click it to see source CRS, served CRS, transformation and source id. Confirm:

- the OBJECTID / GlobalID and edit date match
- the **source CRS** Substriva shows is the one ArcGIS Pro shows for the layer
- the **transformation** Substriva shows (`PROJECTION_ONLY_SAME_DATUM` for GDA2020; `HELMERT_7P_EPSG_8048` for GDA94)
  is acceptable to the officer for this purpose

## C. Imagery (20 minutes, both screens side by side)

Both applications use **the same imagery source**, at the same location, at **native resolution**: the Substriva
imagery strip shows no ENLARGED or TILES STRETCHED warning.

For each control feature, judge where the bed outline sits relative to the visible bed edge in the imagery:

- **Aligned within the imagery's stated accuracy** (or within 1-2 imagery pixels if no accuracy is stated)
- **Offset** (estimate the distance and direction: in ArcGIS Pro use the Measure tool; in Substriva compare against
  the pixel size shown in the strip)
- **Cannot judge** (edge not visible, shadow, canopy, capture date older than the bed)

**The result must be the same in both applications.** A difference between ArcGIS Pro and Substriva for the same
sources is a Substriva defect: record it, screenshot both, and stop the acceptance. A shared offset belongs to the
sources (capture accuracy, capture date, digitising), not to Substriva. Record it as a source property, not a fix.

Take one screenshot per control feature in Substriva at native zoom, with the panel open.

## D. GDA2020 result (5 minutes)

Record the storage CRS Substriva shows (`EPSG:7844` for GDA sources; `EPSG:4326` for a WGS 84 source, which is never
called GDA2020) and the **P vs I** and **W vs P** maxima from section A.

## E. Sign-off

The officer and you sign section E of the report. Each states one of:

- **Accepted for pilot use at the scale stated**, for example "beds can be identified and linked; positional
  agreement is within the imagery's stated ±0.2 m". State the scale. Do not write "survey accurate".
- **Accepted with recorded discrepancies**: list them, with who will act and how.
- **Not accepted**: the reason, and what would change the answer.
