# Parcel search: switch-on procedure

Parcel search (SPI, Lot on Plan, plan number, parcel at a point) is built and tested against a simulated service.
It stays **off** until an operator has confirmed the live Vicmap service behaves as the adapter expects.

## Source

| Item | Value | How established |
| --- | --- | --- |
| Dataset | Vicmap Property: parcel polygon with parcel detail | DataVic catalogue, 6 Oct 2026 |
| Service | `https://opendata.maps.vic.gov.au/geoserver/wfs` | DataVic resource "V_PARCEL_MP WFS" |
| Layer | `open-data-platform:v_parcel_mp` | Live `DescribeFeatureType`, 6 Oct 2026 |
| Fields used | `parcel_spi`, `parcel_lot_number`, `parcel_plan_number`, `parcel_pfi`, `parcel_status`, `parcel_crown_status`, `parv_horiz_pos_uncertainty`, `parcel_ufi_created` | Live `DescribeFeatureType` |
| Licence | Creative Commons Attribution 4.0 International | DataVic resource page |
| Attribution shown | "Vicmap Property © State of Victoria, licensed under CC BY 4.0." | Conservative form; confirm the custodian's preferred wording |

Not yet verified live from a deployment: the native CRS of the layer, whether `srsName=EPSG:7844` returns
longitude-first coordinates, and the exact `crs` member the service returns. The adapter refuses (rather than draws)
if any of these differ from what it expects.

## Live check (run from any machine with internet access)

```bash
curl -s 'https://opendata.maps.vic.gov.au/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=open-data-platform:v_parcel_mp&outputFormat=application/json&srsName=EPSG:7844&count=1' \
  | python3 -c "import sys,json; d=json.load(sys.stdin); f=d['features'][0]; print(d.get('crs')); print(f['geometry']['coordinates'][0][0][0]); print({k:f['properties'].get(k) for k in ['parcel_spi','parcel_lot_number','parcel_plan_number']})"
```

Pass when: the `crs` printed names EPSG 7844 (or is absent), the first coordinate is longitude (about 141-150)
then latitude (about -34 to -39), and the three fields print values.

Then search one SPI you can confirm independently (for example in the council's own GIS) and check the boundary
matches.

## Switch on

Set in the Pages project (Production and Preview separately):

```
VICMAP_PARCEL_SEARCH = enabled
```

Address search uses a different, not yet verified layer (`open-data-platform:address`, field `ezi_address`). Verify its
schema and licence with the same method before setting `VICMAP_ADDRESS_SEARCH = enabled`.

## What the officer sees

Every result states that a cadastral parcel does not establish who manages the land. Management is reported as
UNKNOWN unless the organisation's own Substriva records overlap the parcel, and even then only as "records nearby".
