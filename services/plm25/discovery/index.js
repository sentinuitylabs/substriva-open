/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
const SERVICE =
  "https://corp-gis.mapshare.vic.gov.au/arcgis/rest/services/Mapshare/PublicLandAndPark/MapServer";

const LAYER_ID = 10;
const LAYER_URL = `${SERVICE}/${LAYER_ID}`;

const DATASET_METADATA =
  "https://discover.data.vic.gov.au/dataset/public-land-management-plm25";

const LICENSE_URL =
  "https://creativecommons.org/licenses/by/4.0/";

const RESOLVE_FIELDS = [
  "OBJECTID",
  "gener_type",
  "gener_desc",
  "poly_sourc",
  "name",
  "label",
  "labelshort",
  "name_sourc",
  "lu_code",
  "mmgt_ongen",
  "mmgt_ongrd",
  "mmtgen",
  "rec_cat",
  "plu_code",
  "rec_sbcat",
  "study_area",
  "area_code",
  "rec_code",
  "prims_id",
  "mng_group",
  "mng_spec",
  "iucn_cat",
  "date_lccap",
  "date_est",
  "impl_stat",
  "res_date",
  "stgame_res",
  "act",
  "addtl_acts",
  "sched",
  "pkarea_ty",
  "lga_name",
  "lga_code",
  "plm_id",
  "area_ha",
  "perimeter",
  "vers_date"
].join(",");

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

async function fetchJson(url) {
  const started = Date.now();

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json"
    }
  });

  const elapsed_ms = Date.now() - started;

  if (!response.ok) {
    throw new Error(`Upstream HTTP ${response.status}`);
  }

  const data = await response.json();

  if (data?.error) {
    throw new Error(
      `ArcGIS error ${data.error.code ?? "unknown"}: ${
        data.error.message ?? "unknown error"
      }`
    );
  }

  return {
    data,
    elapsed_ms
  };
}

function provenance(env) {
  return {
    adapter: env.ADAPTER_REF ?? null,

    source: {
      dataset: "Public Land Management (PLM25)",
      organisation:
        "Department of Energy, Environment and Climate Action (DEECA)",
      dataset_metadata: DATASET_METADATA,
      authoritative_distribution: {
        protocol: "OGC WFS 2.0",
        endpoint:
          "https://opendata.maps.vic.gov.au/geoserver/wfs",
        feature_type: "open-data-platform:plm25"
      },
      supplementary_service: {
        protocol: "ArcGIS REST",
        endpoint: SERVICE,
        layer_id: LAYER_ID
      }
    },

    licence: {
      name: "Creative Commons Attribution 4.0 International",
      url: LICENSE_URL,
      attribution:
        "Source: State Government of Victoria / Department of Energy, Environment and Climate Action (DEECA). Public Land Management (PLM25).",
      modifications_notice:
        "Substriva resolver output is a derived interpretation of source attributes; original PLM25 source fields are preserved."
    },

    interpretation_limits: {
      recorded_manager_is_not_automatically_operational_responsibility: true,
      herbicide_responsibility_confirmed: false,
      maintenance_responsibility_confirmed: false,
      legal_responsibility_confirmed: false
    }
  };
}
async function discover(env) {
  const metadataUrl = `${LAYER_URL}?f=json`;

  const countUrl =
    `${LAYER_URL}/query?` +
    new URLSearchParams({
      where: "1=1",
      returnCountOnly: "true",
      f: "json"
    });

  const sampleUrl =
    `${LAYER_URL}/query?` +
    new URLSearchParams({
      where: "1=1",
      outFields: "*",
      returnGeometry: "false",
      resultRecordCount: "3",
      orderByFields: "OBJECTID ASC",
      f: "json"
    });

  const [metadata, count, sample] = await Promise.all([
    fetchJson(metadataUrl),
    fetchJson(countUrl),
    fetchJson(sampleUrl)
  ]);

  return json({
    ok: true,

    adapter: env.ADAPTER_REF ?? null,

    publication_enabled: false,
    database_writes_enabled: false,

    source: {
      dataset: "Public Land Management (PLM25)",
      dataset_metadata: DATASET_METADATA,
      service: SERVICE,
      layer_id: LAYER_ID,
      layer_name: metadata.data.name ?? null,
      geometry_type: metadata.data.geometryType ?? null,
      spatial_reference: metadata.data.extent?.spatialReference ?? null,
      max_record_count: metadata.data.maxRecordCount ?? null,
      supported_query_formats:
        metadata.data.supportedQueryFormats ?? null,
      capabilities: metadata.data.capabilities ?? null
    },

    live: {
      feature_count: count.data.count ?? null,
      fields: metadata.data.fields ?? [],
      sample_attributes:
        sample.data.features?.map((feature) => feature.attributes) ?? [],

      requests: {
        metadata_ms: metadata.elapsed_ms,
        count_ms: count.elapsed_ms,
        sample_ms: sample.elapsed_ms
      }
    },

    provenance: provenance(env)
  });
}

function pointOnSegment(px, py, ax, ay, bx, by) {
  const distanceTolerance = 1e-7;

  const dx = bx - ax;
  const dy = by - ay;

  const lengthSq =
    dx * dx +
    dy * dy;

  if (lengthSq === 0) {
    const pointDistance =
      Math.hypot(px - ax, py - ay);

    return pointDistance <= distanceTolerance;
  }

  const length = Math.sqrt(lengthSq);

  const cross =
    (px - ax) * dy -
    (py - ay) * dx;

  const perpendicularDistance =
    Math.abs(cross) / length;

  if (perpendicularDistance > distanceTolerance) {
    return false;
  }

  const projection =
    ((px - ax) * dx +
     (py - ay) * dy) /
    lengthSq;

  return (
    projection >= -1e-9 &&
    projection <= 1 + 1e-9
  );
}
function classifyPointInRing(lng, lat, ring) {
  let inside = false;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = Number(ring[i][0]);
    const yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]);
    const yj = Number(ring[j][1]);

    if (pointOnSegment(lng, lat, xj, yj, xi, yi)) {
      return "boundary";
    }

    const intersects =
      yi > lat !== yj > lat &&
      lng <
        ((xj - xi) * (lat - yi)) /
          (yj - yi) +
          xi;

    if (intersects) {
      inside = !inside;
    }
  }

  return inside ? "inside" : "outside";
}

function classifyPointInPolygon(lng, lat, polygon) {
  if (!Array.isArray(polygon) || polygon.length === 0) {
    return "outside";
  }

  const outer = classifyPointInRing(
    lng,
    lat,
    polygon[0]
  );

  if (outer === "boundary") {
    return "boundary";
  }

  if (outer !== "inside") {
    return "outside";
  }

  for (let i = 1; i < polygon.length; i++) {
    const hole = classifyPointInRing(
      lng,
      lat,
      polygon[i]
    );

    if (hole === "boundary") {
      return "boundary";
    }

    if (hole === "inside") {
      return "outside";
    }
  }

  return "inside";
}

function classifyPointInGeometry(lng, lat, geometry) {
  if (!geometry) {
    return "outside";
  }

  if (geometry.type === "Polygon") {
    return classifyPointInPolygon(
      lng,
      lat,
      geometry.coordinates
    );
  }

  if (geometry.type === "MultiPolygon") {
    let sawBoundary = false;

    for (const polygon of geometry.coordinates ?? []) {
      const result =
        classifyPointInPolygon(
          lng,
          lat,
          polygon
        );

      if (result === "inside") {
        return "inside";
      }

      if (result === "boundary") {
        sawBoundary = true;
      }
    }

    return sawBoundary
      ? "boundary"
      : "outside";
  }

  return "outside";
}

async function resolve(request, env) {
  const url = new URL(request.url);

  const latRaw = url.searchParams.get("lat");
  const lngRaw = url.searchParams.get("lng");

  if (latRaw === null || lngRaw === null) {
    return json(
      {
        ok: false,
        error: "lat and lng query parameters are required"
      },
      400
    );
  }

  const lat = Number(latRaw);
  const lng = Number(lngRaw);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return json(
      {
        ok: false,
        error: "Invalid latitude or longitude"
      },
      400
    );
  }

  const WFS =
    "https://opendata.maps.vic.gov.au/geoserver/wfs";

  const TYPE_NAME =
    "open-data-platform:plm25";

  const DELTA = 0.00005;

  const minLng = lng - DELTA;
  const maxLng = lng + DELTA;
  const minLat = lat - DELTA;
  const maxLat = lat + DELTA;

  const bboxFilter =
    `BBOX(geom,${minLng},${minLat},${maxLng},${maxLat},'EPSG:4326')`;

  const params = new URLSearchParams({
    service: "WFS",
    version: "2.0.0",
    request: "GetFeature",
    typeNames: TYPE_NAME,
    outputFormat: "application/json",
    srsName: "EPSG:4326",
    cql_filter: bboxFilter
  });

  const started = Date.now();

  const upstream = await fetch(
    `${WFS}?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Accept: "application/json"
      }
    }
  );

  const elapsedMs = Date.now() - started;

  if (!upstream.ok) {
    throw new Error(
      `WFS upstream HTTP ${upstream.status}`
    );
  }

  const data = await upstream.json();

  const features = Array.isArray(data.features)
    ? data.features
    : [];

  const candidates = features.map((feature) => {
    const spatialRelationship =
      classifyPointInGeometry(
        lng,
        lat,
        feature.geometry
      );

    return {
      feature_id: feature.id ?? null,
      spatial_relationship: spatialRelationship,
      ...(feature.properties ?? {})
    };
  });

  const exactMatches = candidates.filter(
    (candidate) =>
      candidate.spatial_relationship === "inside" ||
      candidate.spatial_relationship === "boundary"
  );

  const insideMatches = exactMatches.filter(
    (candidate) =>
      candidate.spatial_relationship === "inside"
  );

  const boundaryMatches = exactMatches.filter(
    (candidate) =>
      candidate.spatial_relationship === "boundary"
  );

  return json({
    ok: true,

    publication_enabled: false,
    database_writes_enabled: false,

    query: {
      latitude: lat,
      longitude: lng,
      method:
        "WFS_BBOX_THEN_LOCAL_POINT_IN_POLYGON",
      candidate_tolerance_degrees: DELTA,
      output_crs: "EPSG:4326"
    },

    candidate_count: candidates.length,
    exact_match_count: exactMatches.length,
    inside_match_count: insideMatches.length,
    boundary_match_count: boundaryMatches.length,

    matched: exactMatches.length > 0,

    ambiguous:
      exactMatches.length > 1 ||
      boundaryMatches.length > 0,

    matches: exactMatches,

    candidates,

    interpretation: {
      source_statement:
        "PLM25 candidates are retrieved by a small WFS bounding-box query and then classified locally against the returned GeoJSON polygon geometry.",

      boundary_treatment:
        "A boundary result is preserved as boundary and is not silently assigned to one neighbouring polygon.",

      multiple_matches_are_preserved: true,

      recorded_management_only:
        "PLM25 land-manager fields are source attributes and are not by themselves evidence of operational, maintenance, herbicide or legal responsibility.",

      responsible_entity_confirmed: false,
      maintenance_entity_confirmed: false,
      herbicide_decision_maker_confirmed: false
    },

    provenance: {
      ...provenance(env),

      delivery: {
        protocol: "OGC WFS 2.0",
        endpoint: WFS,
        feature_type: TYPE_NAME,
        geometry_field: "geom",
        requested_crs: "EPSG:4326"
      },

      spatial_resolution: {
        candidate_method: "WFS BBOX",
        exact_method: "local GeoJSON point-in-polygon",
        boundary_is_explicit: true
      },

      retrieved_at: new Date().toISOString(),
      upstream_request_ms: elapsedMs
    }
  });
}
export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);

      if (request.method !== "GET") {
        return json(
          {
            ok: false,
            error: "Method not allowed"
          },
          405
        );
      }

      if (url.pathname === "/" || url.pathname === "/health") {
        return json({
          ok: true,
          adapter: env.ADAPTER_REF ?? null,
          publication_enabled: false,
          database_writes_enabled: false,
          endpoints: ["/discover", "/resolve?lat=...&lng=..."]
        });
      }

      if (url.pathname === "/discover") {
        return await discover(env);
      }

      if (url.pathname === "/resolve") {
        return await resolve(request, env);
      }

      return json(
        {
          ok: false,
          error: "Not found"
        },
        404
      );
    } catch (error) {
      return json(
        {
          ok: false,
          error: "Discovery adapter upstream failure",
          detail: String(error?.message ?? error),

          publication_enabled: false,
          database_writes_enabled: false
        },
        502
      );
    }
  }
};
