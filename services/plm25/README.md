# SUBSTRIVA PLM25 Discovery Adapter — 2026-09-26

Purpose: inspect the live Victorian PLM25 ArcGIS service before designing Substriva's staging schema.

Safety properties:
- no D1 binding
- no R2 binding
- no database writes
- no sites/events publication
- GET-only discovery endpoints
- no safety/clearance claims

The adapter calls the Victorian Mapshare ArcGIS REST service and returns:
- live layer name
- geometry type
- spatial reference
- max record count
- supported query formats
- live feature count
- full field list
- three sample attribute records

Workflow:
1. VERIFY_PLM25_DISCOVERY_ADAPTER.ps1
2. DEPLOY_PLM25_DISCOVERY_ADAPTER.ps1 -Apply
3. GET /discover once
4. use the resulting live schema to design the staging migration