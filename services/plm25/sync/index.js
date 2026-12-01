/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
const SOURCE_KEY = "vic-deeca-plm25";

const DATASET_NAME =
  "Public Land Management (PLM25)";

const ORGANISATION =
  "Department of Energy, Environment and Climate Action (DEECA)";

const DATASET_METADATA =
  "https://discover.data.vic.gov.au/dataset/public-land-management-plm25";

const WFS =
  "https://opendata.maps.vic.gov.au/geoserver/wfs";

const TYPE_NAME =
  "open-data-platform:plm25";

const OUTPUT_CRS =
  "EPSG:4326";

const CHUNK_SIZE = 500;

// GeoServer caps lightweight catalogue responses at 5,000 features.
const CATALOG_PAGE_SIZE = 5000;

// Maximum exact-FID geometry chunks handled by one scheduled/manual invocation.
// Keeps ingestion resumable and bounded.
const MAX_CHUNKS_PER_INVOCATION = 2;

const LICENSE_NAME =
  "Creative Commons Attribution 4.0 International";

const LICENSE_URL =
  "https://creativecommons.org/licenses/by/4.0/";

const ATTRIBUTION =
  "Source: State Government of Victoria / Department of Energy, Environment and Climate Action (DEECA). Public Land Management (PLM25).";


function json(value, status = 200) {
  return new Response(
    JSON.stringify(value, null, 2),
    {
      status,
      headers: {
        "content-type":
          "application/json; charset=utf-8",
        "cache-control":
          "no-store"
      }
    }
  );
}


function nowIso() {
  return new Date().toISOString();
}


async function sha256Hex(input) {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : input;

  const digest =
    await crypto.subtle.digest(
      "SHA-256",
      bytes
    );

  return [...new Uint8Array(digest)]
    .map((b) =>
      b.toString(16).padStart(2, "0")
    )
    .join("");
}


function makeWfsUrl(parameters) {
  const params =
    new URLSearchParams({
      service: "WFS",
      version: "2.0.0",
      ...parameters
    });

  return `${WFS}?${params.toString()}`;
}


async function fetchWithTimeout(
  url,
  timeoutMs = 90000
) {
  const controller =
    new AbortController();

  const timer =
    setTimeout(
      () => controller.abort(),
      timeoutMs
    );

  try {
    return await fetch(
      url,
      {
        method: "GET",
        headers: {
          accept:
            "application/json, application/xml, text/xml;q=0.9"
        },
        signal: controller.signal
      }
    );
  }
  finally {
    clearTimeout(timer);
  }
}


async function getSourceFeatureCount() {
  const url =
    makeWfsUrl({
      request: "GetFeature",
      typeNames: TYPE_NAME,
      resultType: "hits"
    });

  const response =
    await fetchWithTimeout(url);

  if (!response.ok) {
    throw new Error(
      `WFS hits HTTP ${response.status}`
    );
  }

  const text =
    await response.text();

  const match =
    text.match(
      /numberMatched=["'](\d+)["']/i
    ) ??
    text.match(
      /numberOfFeatures=["'](\d+)["']/i
    );

  if (!match) {
    throw new Error(
      "Could not determine WFS feature count"
    );
  }

  const count =
    Number(match[1]);

  if (!Number.isSafeInteger(count)) {
    throw new Error(
      "Invalid WFS feature count"
    );
  }

  return count;
}


async function getLatestSourceRecord() {
  const url =
    makeWfsUrl({
      request: "GetFeature",
      typeNames: TYPE_NAME,
      outputFormat: "application/json",
      srsName: OUTPUT_CRS,
      count: "1",
      sortBy: "vers_date D",
      propertyName:
        "plm_id,vers_date"
    });

  const response =
    await fetchWithTimeout(url);

  if (!response.ok) {
    throw new Error(
      `WFS latest-record HTTP ${response.status}`
    );
  }

  const data =
    await response.json();

  const feature =
    Array.isArray(data.features)
      ? data.features[0]
      : null;

  if (!feature) {
    throw new Error(
      "WFS returned no PLM25 latest record"
    );
  }

  return {
    feature_id:
      feature.id ?? null,

    plm_id:
      feature.properties?.plm_id ??
      null,

    vers_date:
      feature.properties?.vers_date ??
      null
  };
}


async function inspectSource() {
  const [
    featureCount,
    latest
  ] =
    await Promise.all([
      getSourceFeatureCount(),
      getLatestSourceRecord()
    ]);

  const fingerprintInput =
    JSON.stringify({
      source_key: SOURCE_KEY,
      feature_count: featureCount,
      latest_feature_id:
        latest.feature_id,
      latest_plm_id:
        latest.plm_id,
      latest_vers_date:
        latest.vers_date
    });

  return {
    feature_count:
      featureCount,

    latest,

    fingerprint:
      await sha256Hex(
        fingerprintInput
      ),

    fingerprint_basis:
      fingerprintInput
  };
}


async function ensureSourceState(env) {
  const now =
    nowIso();

  await env.SOURCE_SYNC
    .prepare(`
      INSERT OR IGNORE INTO source_state (
        source_key,
        dataset_name,
        endpoint,
        feature_type,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?)
    `)
    .bind(
      SOURCE_KEY,
      DATASET_NAME,
      WFS,
      TYPE_NAME,
      now
    )
    .run();
}


async function readSourceState(env) {
  return await env.SOURCE_SYNC
    .prepare(`
      SELECT *
      FROM source_state
      WHERE source_key = ?
    `)
    .bind(SOURCE_KEY)
    .first();
}


async function readRun(
  env,
  runId
) {
  return await env.SOURCE_SYNC
    .prepare(`
      SELECT *
      FROM sync_runs
      WHERE run_id = ?
    `)
    .bind(runId)
    .first();
}


async function failRun(
  env,
  runId,
  error
) {
  const timestamp =
    nowIso();

  await env.SOURCE_SYNC
    .prepare(`
      UPDATE sync_runs
      SET
        status = 'failed',
        failed_at = ?,
        error = ?
      WHERE run_id = ?
    `)
    .bind(
      timestamp,
      String(error).slice(0, 4000),
      runId
    )
    .run();

  await env.SOURCE_SYNC
    .prepare(`
      UPDATE source_state
      SET
        current_run_id = NULL,
        updated_at = ?
      WHERE
        source_key = ?
        AND current_run_id = ?
    `)
    .bind(
      timestamp,
      SOURCE_KEY,
      runId
    )
    .run();
}


async function startRun(
  env,
  source,
  forceStart = false
) {
  const state =
    await readSourceState(env);

  if (state?.current_run_id) {
    return {
      started: false,
      reason: "run_already_active",
      run_id:
        state.current_run_id
    };
  }

  if (
    !forceStart &&
    state?.current_snapshot_run_id &&
    state?.current_fingerprint ===
      source.fingerprint
  ) {
    const timestamp =
      nowIso();

    await env.SOURCE_SYNC
      .prepare(`
        UPDATE source_state
        SET
          observed_fingerprint = ?,
          observed_feature_count = ?,
          observed_vers_date = ?,
          checked_at = ?,
          updated_at = ?
        WHERE source_key = ?
      `)
      .bind(
        source.fingerprint,
        source.feature_count,
        source.latest.vers_date,
        timestamp,
        timestamp,
        SOURCE_KEY
      )
      .run();

    return {
      started: false,
      reason: "source_unchanged",
      current_snapshot_run_id:
        state.current_snapshot_run_id
    };
  }

  const runId =
    crypto.randomUUID();

  const timestamp =
    nowIso();

  const prefix =
    `plm25/runs/${runId}`;

  await env.SOURCE_SYNC
    .prepare(`
      INSERT INTO sync_runs (
        run_id,
        source_key,
        status,
        source_fingerprint,
        source_feature_count,
        source_vers_date,
        next_start_index,
        ingested_count,
        chunk_count,
        snapshot_prefix,
        started_at
      )
      VALUES (
        ?, ?, 'cataloging',
        ?, ?, ?,
        0, 0, 0,
        ?, ?
      )
    `)
    .bind(
      runId,
      SOURCE_KEY,
      source.fingerprint,
      source.feature_count,
      source.latest.vers_date,
      prefix,
      timestamp
    )
    .run();

  await env.SOURCE_SYNC
    .prepare(`
      UPDATE source_state
      SET
        observed_fingerprint = ?,
        observed_feature_count = ?,
        observed_vers_date = ?,
        current_run_id = ?,
        checked_at = ?,
        updated_at = ?
      WHERE source_key = ?
    `)
    .bind(
      source.fingerprint,
      source.feature_count,
      source.latest.vers_date,
      runId,
      timestamp,
      timestamp,
      SOURCE_KEY
    )
    .run();

  return {
    started: true,
    reason: "new_source_revision",
    run_id: runId,
    expected_count:
      source.feature_count,
    source_vers_date:
      source.latest.vers_date,
    snapshot_prefix:
      prefix
  };
}


async function fetchCataloguePage(
  startIndex
) {
  const url =
    makeWfsUrl({
      request: "GetFeature",
      typeNames: TYPE_NAME,
      outputFormat: "application/json",
      count:
        String(CATALOG_PAGE_SIZE),
      startIndex:
        String(startIndex),
      propertyName:
        "plm_id,area_ha,perimeter",
      sortBy:
        "plm_id A,area_ha A,perimeter A"
    });

  const response =
    await fetchWithTimeout(
      url,
      120000
    );

  if (!response.ok) {
    throw new Error(
      `WFS catalogue HTTP ${response.status} at startIndex ${startIndex}`
    );
  }

  const data =
    await response.json();

  if (
    data.type !== "FeatureCollection" ||
    !Array.isArray(data.features)
  ) {
    throw new Error(
      `Unexpected WFS catalogue payload at startIndex ${startIndex}`
    );
  }

  return data.features;
}


function canonicalFeatureIdListHashInput(
  featureIds
) {
  return featureIds.join("\n");
}


async function collectCatalogueFeatureIds(
  expectedCount
) {
  const ids = [];

  for (
    let startIndex = 0;
    startIndex < expectedCount;
    startIndex += CATALOG_PAGE_SIZE
  ) {
    const features =
      await fetchCataloguePage(
        startIndex
      );

    if (features.length === 0) {
      throw new Error(
        `Unexpected empty catalogue page at startIndex ${startIndex}`
      );
    }

    for (const feature of features) {
      const featureId =
        feature?.id;

      if (
        typeof featureId !== "string" ||
        featureId.length === 0
      ) {
        throw new Error(
          `Catalogue feature missing feature ID at startIndex ${startIndex}`
        );
      }

      ids.push(featureId);
    }
  }

  if (ids.length !== expectedCount) {
    throw new Error(
      `Catalogue count mismatch: ${ids.length} != ${expectedCount}`
    );
  }

  const unique =
    new Set(ids);

  if (unique.size !== expectedCount) {
    throw new Error(
      `Catalogue feature IDs are not unique: ${unique.size} unique of ${expectedCount}`
    );
  }

  // Once completeness is proven, sort only by the authoritative WFS FID.
  // This removes every dependency on non-unique PLM attributes for ingestion.
  return [...unique].sort();
}


async function buildCatalogue(
  env,
  run
) {
  const expectedCount =
    Number(
      run.source_feature_count
    );

  const featureIds =
    await collectCatalogueFeatureIds(
      expectedCount
    );

  const membershipHash =
    await sha256Hex(
      canonicalFeatureIdListHashInput(
        featureIds
      )
    );

  const catalogue = {
    schema:
      "substriva.plm25-fid-catalogue/v1",
    source_key:
      SOURCE_KEY,
    run_id:
      run.run_id,
    source_fingerprint:
      run.source_fingerprint,
    source_feature_count:
      expectedCount,
    membership_sha256:
      membershipHash,
    feature_ids:
      featureIds
  };

  const catalogueText =
    JSON.stringify(
      catalogue
    );

  const catalogueKey =
    `${run.snapshot_prefix}/catalogue.json`;

  await env.SNAPSHOTS.put(
    catalogueKey,
    catalogueText,
    {
      httpMetadata: {
        contentType:
          "application/json"
      },
      customMetadata: {
        source_key:
          SOURCE_KEY,
        run_id:
          run.run_id,
        feature_count:
          String(expectedCount),
        membership_sha256:
          membershipHash
      }
    }
  );

  await env.SOURCE_SYNC
    .prepare(`
      UPDATE sync_runs
      SET
        status = 'ingesting',
        ingestion_mode = 'fid-v1',
        catalogue_key = ?,
        catalogue_sha256 = ?,
        catalogue_feature_count = ?,
        next_start_index = 0,
        ingested_count = 0,
        chunk_count = 0,
        error = NULL
      WHERE run_id = ?
    `)
    .bind(
      catalogueKey,
      membershipHash,
      expectedCount,
      run.run_id
    )
    .run();

  return {
    catalogue_built:
      true,
    catalogue_key:
      catalogueKey,
    catalogue_sha256:
      membershipHash,
    feature_count:
      expectedCount
  };
}


async function loadCatalogue(
  env,
  run
) {
  if (
    !run.catalogue_key ||
    !run.catalogue_sha256
  ) {
    throw new Error(
      "Run has no validated FID catalogue"
    );
  }

  const object =
    await env.SNAPSHOTS.get(
      run.catalogue_key
    );

  if (!object) {
    throw new Error(
      "FID catalogue object is missing from R2"
    );
  }

  const text =
    await object.text();

  let catalogue;

  try {
    catalogue =
      JSON.parse(text);
  }
  catch {
    throw new Error(
      "Stored FID catalogue is invalid JSON"
    );
  }

  const ids =
    catalogue?.feature_ids;

  if (!Array.isArray(ids)) {
    throw new Error(
      "Stored FID catalogue has no feature_ids array"
    );
  }

  if (
    ids.length !==
    Number(run.source_feature_count)
  ) {
    throw new Error(
      `Stored FID catalogue count mismatch: ${ids.length} != ${run.source_feature_count}`
    );
  }

  if (new Set(ids).size !== ids.length) {
    throw new Error(
      "Stored FID catalogue contains duplicate feature IDs"
    );
  }

  const membershipHash =
    await sha256Hex(
      canonicalFeatureIdListHashInput(
        ids
      )
    );

  if (
    membershipHash !==
    run.catalogue_sha256
  ) {
    throw new Error(
      "Stored FID catalogue hash does not match D1 ledger"
    );
  }

  return {
    feature_ids:
      ids,
    membership_sha256:
      membershipHash
  };
}


async function fetchChunkByFeatureIds(
  requestedIds
) {
  if (
    !Array.isArray(requestedIds) ||
    requestedIds.length === 0
  ) {
    throw new Error(
      "Cannot fetch an empty FID chunk"
    );
  }

  if (
    new Set(requestedIds).size !==
    requestedIds.length
  ) {
    throw new Error(
      "Requested FID chunk contains duplicates"
    );
  }

  const url =
    makeWfsUrl({
      request: "GetFeature",
      typeNames: TYPE_NAME,
      outputFormat: "application/json",
      srsName: OUTPUT_CRS,
      featureID:
        requestedIds.join(",")
    });

  const response =
    await fetchWithTimeout(
      url,
      120000
    );

  if (!response.ok) {
    throw new Error(
      `WFS exact-FID chunk HTTP ${response.status}`
    );
  }

  const data =
    await response.json();

  if (
    data.type !== "FeatureCollection" ||
    !Array.isArray(data.features)
  ) {
    throw new Error(
      "Unexpected WFS exact-FID payload"
    );
  }

  const returnedById =
    new Map();

  for (const feature of data.features) {
    if (
      !feature ||
      feature.type !== "Feature" ||
      typeof feature.id !== "string"
    ) {
      throw new Error(
        "Exact-FID response contains an invalid GeoJSON feature"
      );
    }

    if (returnedById.has(feature.id)) {
      throw new Error(
        `Exact-FID response duplicated ${feature.id}`
      );
    }

    returnedById.set(
      feature.id,
      feature
    );
  }

  if (
    returnedById.size !==
    requestedIds.length
  ) {
    throw new Error(
      `Exact-FID membership count mismatch: returned ${returnedById.size} of ${requestedIds.length}`
    );
  }

  for (const returnedId of returnedById.keys()) {
    if (!requestedIds.includes(returnedId)) {
      throw new Error(
        `Exact-FID response returned unexpected feature ${returnedId}`
      );
    }
  }

  const orderedFeatures =
    requestedIds.map(
      (featureId) => {
        const feature =
          returnedById.get(featureId);

        if (!feature) {
          throw new Error(
            `Exact-FID response omitted ${featureId}`
          );
        }

        return feature;
      }
    );

  const canonical = {
    type:
      "FeatureCollection",
    features:
      orderedFeatures
  };

  const raw =
    JSON.stringify(canonical);

  return {
    raw,
    data:
      canonical,
    hash:
      await sha256Hex(raw),
    requested_fids_sha256:
      await sha256Hex(
        canonicalFeatureIdListHashInput(
          requestedIds
        )
      )
  };
}


function inspectChunkFeatures(
  features
) {
  if (features.length === 0) {
    return {
      feature_count: 0,
      first_feature_id: null,
      last_feature_id: null,
      first_plm_id: null,
      last_plm_id: null
    };
  }

  for (const feature of features) {
    if (
      !feature ||
      feature.type !== "Feature" ||
      typeof feature.id !== "string"
    ) {
      throw new Error(
        "Chunk contains invalid GeoJSON feature"
      );
    }

    const plmId =
      Number(
        feature.properties?.plm_id
      );

    if (!Number.isFinite(plmId)) {
      throw new Error(
        "Chunk contains feature without valid plm_id"
      );
    }
  }

  const first =
    features[0];

  const last =
    features[
      features.length - 1
    ];

  return {
    feature_count:
      features.length,
    first_feature_id:
      first.id,
    last_feature_id:
      last.id,
    first_plm_id:
      Number(first.properties.plm_id),
    last_plm_id:
      Number(last.properties.plm_id)
  };
}


async function ingestOneChunk(
  env,
  run,
  catalogueIds
) {
  const startIndex =
    Number(
      run.next_start_index
    );

  const chunkIndex =
    Number(
      run.chunk_count
    );

  const requestedIds =
    catalogueIds.slice(
      startIndex,
      Math.min(
        startIndex + CHUNK_SIZE,
        catalogueIds.length
      )
    );

  if (requestedIds.length === 0) {
    throw new Error(
      `No catalogue FIDs remain at index ${startIndex}`
    );
  }

  const {
    raw,
    data,
    hash,
    requested_fids_sha256
  } =
    await fetchChunkByFeatureIds(
      requestedIds
    );

  const inspection =
    inspectChunkFeatures(
      data.features
    );

  if (
    inspection.feature_count !==
    requestedIds.length
  ) {
    throw new Error(
      `Exact-FID chunk count mismatch at catalogue index ${startIndex}`
    );
  }

  const padded =
    String(chunkIndex)
      .padStart(5, "0");

  const r2Key =
    `${run.snapshot_prefix}/chunks/${padded}-${startIndex}.geojson`;

  await env.SNAPSHOTS.put(
    r2Key,
    raw,
    {
      httpMetadata: {
        contentType:
          "application/geo+json"
      },
      customMetadata: {
        source_key:
          SOURCE_KEY,
        run_id:
          run.run_id,
        catalogue_start_index:
          String(startIndex),
        feature_count:
          String(inspection.feature_count),
        requested_fids_sha256,
        sha256:
          hash
      }
    }
  );

  const timestamp =
    nowIso();

  await env.SOURCE_SYNC.batch([
    env.SOURCE_SYNC
      .prepare(`
        INSERT INTO sync_chunks (
          run_id,
          chunk_index,
          start_index,
          feature_count,
          r2_key,
          sha256,
          requested_fids_sha256,
          first_feature_id,
          last_feature_id,
          first_plm_id,
          last_plm_id,
          created_at
        )
        VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?
        )
      `)
      .bind(
        run.run_id,
        chunkIndex,
        startIndex,
        inspection.feature_count,
        r2Key,
        hash,
        requested_fids_sha256,
        inspection.first_feature_id,
        inspection.last_feature_id,
        inspection.first_plm_id,
        inspection.last_plm_id,
        timestamp
      ),

    env.SOURCE_SYNC
      .prepare(`
        UPDATE sync_runs
        SET
          next_start_index =
            next_start_index + ?,
          ingested_count =
            ingested_count + ?,
          chunk_count =
            chunk_count + 1
        WHERE run_id = ?
      `)
      .bind(
        inspection.feature_count,
        inspection.feature_count,
        run.run_id
      )
  ]);

  return {
    r2_key:
      r2Key,
    sha256:
      hash,
    requested_fids_sha256,
    ...inspection
  };
}

async function finalizeRun(
  env,
  runId
) {
  const run =
    await readRun(
      env,
      runId
    );

  if (!run) {
    throw new Error(
      "Run disappeared before finalization"
    );
  }

  if (
    Number(run.ingested_count) !==
    Number(run.source_feature_count)
  ) {
    throw new Error(
      `Cannot finalize: ingested ${run.ingested_count} of ${run.source_feature_count}`
    );
  }

  // Re-inspect the source before promotion.
  // If PLM25 changed while the snapshot was being constructed,
  // quarantine this run instead of promoting mixed revisions.
  const freshSource =
    await inspectSource();

  if (
    freshSource.fingerprint !==
    run.source_fingerprint
  ) {
    throw new Error(
      "Source changed during snapshot ingestion"
    );
  }

  const chunks =
    (
      await env.SOURCE_SYNC
        .prepare(`
          SELECT
            chunk_index,
            start_index,
            feature_count,
            r2_key,
            sha256,
            requested_fids_sha256,
            first_feature_id,
            last_feature_id,
            first_plm_id,
            last_plm_id
          FROM sync_chunks
          WHERE run_id = ?
          ORDER BY chunk_index ASC
        `)
        .bind(runId)
        .all()
    ).results ?? [];

  const chunkTotal =
    chunks.reduce(
      (sum, chunk) =>
        sum +
        Number(
          chunk.feature_count
        ),
      0
    );

  if (
    chunkTotal !==
    Number(run.source_feature_count)
  ) {
    throw new Error(
      `Chunk validation failed: ${chunkTotal} != ${run.source_feature_count}`
    );
  }

  if (
    !run.catalogue_key ||
    !run.catalogue_sha256 ||
    Number(run.catalogue_feature_count) !==
      Number(run.source_feature_count)
  ) {
    throw new Error(
      "Cannot finalize without a complete FID catalogue"
    );
  }

  const catalogue =
    await loadCatalogue(
      env,
      run
    );

  let expectedStartIndex =
    0;

  for (
    let i = 0;
    i < chunks.length;
    i++
  ) {
    const chunk =
      chunks[i];

    if (
      Number(chunk.chunk_index) !== i ||
      Number(chunk.start_index) !==
        expectedStartIndex
    ) {
      throw new Error(
        `Chunk ledger is not contiguous at chunk ${i}`
      );
    }

    const expectedIds =
      catalogue.feature_ids.slice(
        expectedStartIndex,
        expectedStartIndex +
          Number(chunk.feature_count)
      );

    const expectedMembershipHash =
      await sha256Hex(
        canonicalFeatureIdListHashInput(
          expectedIds
        )
      );

    if (
      expectedMembershipHash !==
      chunk.requested_fids_sha256
    ) {
      throw new Error(
        `Chunk FID membership hash mismatch at chunk ${i}`
      );
    }

    expectedStartIndex +=
      Number(chunk.feature_count);
  }

  if (
    expectedStartIndex !==
    Number(run.source_feature_count)
  ) {
    throw new Error(
      "Chunk ledger does not cover the complete FID catalogue"
    );
  }

  // Rebuild the lightweight source catalogue before promotion.
  // This catches membership changes even when feature count/latest vers_date stay unchanged.
  const freshFeatureIds =
    await collectCatalogueFeatureIds(
      Number(run.source_feature_count)
    );

  const freshCatalogueHash =
    await sha256Hex(
      canonicalFeatureIdListHashInput(
        freshFeatureIds
      )
    );

  if (
    freshCatalogueHash !==
    run.catalogue_sha256
  ) {
    throw new Error(
      "Source FID catalogue changed during snapshot ingestion"
    );
  }

  const manifest = {
    schema:
      "substriva.source-snapshot-manifest/v1",

    status:
      "validated",

    source: {
      source_key:
        SOURCE_KEY,
      dataset:
        DATASET_NAME,
      organisation:
        ORGANISATION,
      dataset_metadata:
        DATASET_METADATA,

      distribution: {
        protocol:
          "OGC WFS 2.0",
        endpoint:
          WFS,
        feature_type:
          TYPE_NAME,
        requested_crs:
          OUTPUT_CRS
      },

      licence: {
        name:
          LICENSE_NAME,
        url:
          LICENSE_URL,
        attribution:
          ATTRIBUTION
      }
    },

    run: {
      run_id:
        run.run_id,

      fingerprint:
        run.source_fingerprint,

      feature_count:
        Number(
          run.source_feature_count
        ),

      source_vers_date:
        run.source_vers_date,

      started_at:
        run.started_at,

      validated_at:
        nowIso()
    },

    storage: {
      immutable_snapshot:
        true,

      chunk_size:
        CHUNK_SIZE,

      chunk_count:
        chunks.length,

      ingestion_mode:
        run.ingestion_mode,

      catalogue: {
        key:
          run.catalogue_key,
        feature_count:
          Number(run.catalogue_feature_count),
        membership_sha256:
          run.catalogue_sha256
      },

      chunks
    },

    interpretation_limits: {
      recorded_manager_is_not_automatically_operational_responsibility:
        true,

      herbicide_responsibility_confirmed:
        false,

      maintenance_responsibility_confirmed:
        false,

      legal_responsibility_confirmed:
        false
    },

    publication: {
      automatically_public:
        false,

      product_database_writes:
        false
    }
  };

  const manifestText =
    JSON.stringify(
      manifest,
      null,
      2
    );

  const manifestHash =
    await sha256Hex(
      manifestText
    );

  const manifestKey =
    `${run.snapshot_prefix}/manifest.json`;

  await env.SNAPSHOTS.put(
    manifestKey,
    manifestText,
    {
      httpMetadata: {
        contentType:
          "application/json"
      },

      customMetadata: {
        run_id:
          run.run_id,
        sha256:
          manifestHash,
        status:
          "validated"
      }
    }
  );

  const timestamp =
    nowIso();

  await env.SOURCE_SYNC.batch([
    env.SOURCE_SYNC
      .prepare(`
        UPDATE sync_runs
        SET
          status = 'validated',
          manifest_key = ?,
          manifest_sha256 = ?,
          completed_at = ?,
          error = NULL
        WHERE run_id = ?
      `)
      .bind(
        manifestKey,
        manifestHash,
        timestamp,
        runId
      ),

    env.SOURCE_SYNC
      .prepare(`
        UPDATE source_state
        SET
          current_fingerprint = ?,
          current_snapshot_run_id = ?,
          current_run_id = NULL,
          observed_fingerprint = ?,
          observed_feature_count = ?,
          observed_vers_date = ?,
          checked_at = ?,
          updated_at = ?
        WHERE source_key = ?
      `)
      .bind(
        run.source_fingerprint,
        runId,
        freshSource.fingerprint,
        freshSource.feature_count,
        freshSource.latest.vers_date,
        timestamp,
        timestamp,
        SOURCE_KEY
      )
  ]);

  return {
    finalized:
      true,

    run_id:
      runId,

    manifest_key:
      manifestKey,

    manifest_sha256:
      manifestHash,

    feature_count:
      chunkTotal,

    chunk_count:
      chunks.length
  };
}


async function continueActiveRun(
  env,
  maxChunks = MAX_CHUNKS_PER_INVOCATION
) {
  const state =
    await readSourceState(env);

  if (
    !state ||
    !state.current_run_id
  ) {
    return {
      active:
        false,
      reason:
        "no_active_run"
    };
  }

  const runId =
    state.current_run_id;

  let run =
    await readRun(
      env,
      runId
    );

  if (!run) {
    throw new Error(
      "source_state references missing run"
    );
  }

  try {
    if (
      run.status ===
      "cataloging"
    ) {
      const catalogue =
        await buildCatalogue(
          env,
          run
        );

      return {
        active:
          true,
        completed:
          false,
        phase:
          "catalogue_complete",
        run_id:
          runId,
        ...catalogue
      };
    }

    if (
      run.status !==
      "ingesting"
    ) {
      return {
        active:
          false,
        reason:
          `run_status_${run.status}`,
        run_id:
          runId
      };
    }

    const catalogue =
      await loadCatalogue(
        env,
        run
      );

    const processed =
      [];

    for (
      let i = 0;
      i <
        maxChunks;
      i++
    ) {
      run =
        await readRun(
          env,
          runId
        );

      if (
        Number(
          run.next_start_index
        ) >=
        Number(
          run.source_feature_count
        )
      ) {
        const final =
          await finalizeRun(
            env,
            runId
          );

        return {
          active:
            false,
          completed:
            true,
          processed,
          ...final
        };
      }

      const result =
        await ingestOneChunk(
          env,
          run,
          catalogue.feature_ids
        );

      processed.push(
        result
      );
    }

    run =
      await readRun(
        env,
        runId
      );

    if (
      Number(
        run.next_start_index
      ) >=
      Number(
        run.source_feature_count
      )
    ) {
      const final =
        await finalizeRun(
          env,
          runId
        );

      return {
        active:
          false,
        completed:
          true,
        processed,
        ...final
      };
    }

    return {
      active:
        true,
      completed:
        false,
      phase:
        "fid_ingestion",
      run_id:
        runId,
      processed_chunks:
        processed.length,
      ingested_count:
        Number(
          run.ingested_count
        ),
      expected_count:
        Number(
          run.source_feature_count
        ),
      next_start_index:
        Number(
          run.next_start_index
        ),
      catalogue_sha256:
        run.catalogue_sha256
    };
  }
  catch (error) {
    await failRun(
      env,
      runId,
      error?.stack ??
        error?.message ??
        String(error)
    );

    throw error;
  }
}

async function markSourceObserved(
  env,
  source
) {
  const timestamp =
    nowIso();

  await env.SOURCE_SYNC
    .prepare(`
      UPDATE source_state
      SET
        observed_fingerprint = ?,
        observed_feature_count = ?,
        observed_vers_date = ?,
        checked_at = ?,
        updated_at = ?
      WHERE source_key = ?
    `)
    .bind(
      source.fingerprint,
      source.feature_count,
      source.latest.vers_date,
      timestamp,
      timestamp,
      SOURCE_KEY
    )
    .run();
}


async function checkSource(
  env
) {
  await ensureSourceState(env);

  const source =
    await inspectSource();

  const state =
    await readSourceState(env);

  let catalogueAudit =
    null;

  let forceStart =
    false;

  if (
    state?.current_snapshot_run_id &&
    state?.current_fingerprint ===
      source.fingerprint
  ) {
    const currentSnapshot =
      await readRun(
        env,
        state.current_snapshot_run_id
      );

    if (currentSnapshot?.catalogue_sha256) {
      const featureIds =
        await collectCatalogueFeatureIds(
          source.feature_count
        );

      const catalogueHash =
        await sha256Hex(
          canonicalFeatureIdListHashInput(
            featureIds
          )
        );

      catalogueAudit = {
        feature_count:
          featureIds.length,
        membership_sha256:
          catalogueHash,
        matches_current_snapshot:
          catalogueHash ===
          currentSnapshot.catalogue_sha256
      };

      if (
        catalogueHash ===
        currentSnapshot.catalogue_sha256
      ) {
        await markSourceObserved(
          env,
          source
        );

        return {
          source: {
            feature_count:
              source.feature_count,
            latest:
              source.latest,
            fingerprint:
              source.fingerprint
          },
          catalogue_audit:
            catalogueAudit,
          start: {
            started:
              false,
            reason:
              "source_unchanged",
            current_snapshot_run_id:
              state.current_snapshot_run_id
          }
        };
      }

      forceStart =
        true;
    }
  }

  const start =
    await startRun(
      env,
      source,
      forceStart
    );

  return {
    source: {
      feature_count:
        source.feature_count,
      latest:
        source.latest,
      fingerprint:
        source.fingerprint
    },
    catalogue_audit:
      catalogueAudit,
    start
  };
}

async function runDailyCheck(
  env
) {
  const checked =
    await checkSource(
      env
    );

  let continuation =
    null;

  if (
    checked.start.started ||
    checked.start.reason ===
      "run_already_active"
  ) {
    continuation =
      await continueActiveRun(
        env
      );
  }

  return {
    checked,
    continuation
  };
}


async function getStatus(
  env
) {
  await ensureSourceState(env);

  const state =
    await readSourceState(env);

  let activeRun =
    null;

  let currentSnapshot =
    null;

  if (state?.current_run_id) {
    activeRun =
      await readRun(
        env,
        state.current_run_id
      );
  }

  if (
    state?.current_snapshot_run_id
  ) {
    currentSnapshot =
      await readRun(
        env,
        state.current_snapshot_run_id
      );
  }

  return {
    ok: true,

    sync_ref:
      env.SYNC_REF ?? null,

    source_key:
      SOURCE_KEY,

    publication_enabled:
      false,

    product_database_writes_enabled:
      false,

    sync_paused:
      env.SYNC_PAUSED === "true",

    ingestion_mode:
      "fid-v1",

    source_state:
      state,

    active_run:
      activeRun,

    current_snapshot:
      currentSnapshot
  };
}


function authorised(
  request,
  env
) {
  if (!env.SYNC_ADMIN_TOKEN) {
    return false;
  }

  const supplied =
    request.headers.get(
      "authorization"
    );

  // Constant-time comparison (security pass 11 Oct 2026).
  const x = new TextEncoder().encode(String(supplied ?? ""));
  const y = new TextEncoder().encode(`Bearer ${env.SYNC_ADMIN_TOKEN}`);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}


export default {
  async fetch(
    request,
    env
  ) {
    const url =
      new URL(request.url);

    if (
      request.method === "GET" &&
      url.pathname === "/health"
    ) {
      return json({
        ok: true,

        worker:
          "substriva-plm25-sync",

        sync_ref:
          env.SYNC_REF ?? null,

        publication_enabled:
          false,

        product_database_writes_enabled:
          false,

        scheduled_sync:
          true,

        sync_paused:
          env.SYNC_PAUSED === "true",

        ingestion_mode:
          "fid-v1"
      });
    }

    if (
      request.method === "GET" &&
      url.pathname === "/status"
    ) {
      return json(
        await getStatus(env)
      );
    }

    if (
      request.method === "POST" &&
      url.pathname ===
        "/admin/check"
    ) {
      if (
        !authorised(
          request,
          env
        )
      ) {
        return json(
          {
            ok: false,
            error:
              "unauthorised"
          },
          401
        );
      }

      return json(
        await runDailyCheck(
          env
        )
      );
    }

    if (
      request.method === "POST" &&
      url.pathname ===
        "/admin/continue"
    ) {
      if (
        !authorised(
          request,
          env
        )
      ) {
        return json(
          {
            ok: false,
            error:
              "unauthorised"
          },
          401
        );
      }

      return json(
        await continueActiveRun(
          env,
          2
        )
      );
    }

    return json(
      {
        ok: false,
        error:
          "not_found"
      },
      404
    );
  },


  async scheduled(
    controller,
    env
  ) {
    if (env.SYNC_PAUSED === "true") {
      return;
    }

    // Daily authoritative source check.
    if (
      controller.cron ===
      "17 2 * * *"
    ) {
      await runDailyCheck(
        env
      );

      return;
    }

    // Hourly continuation of a staged ingest.
    if (
      controller.cron ===
      "7 * * * *"
    ) {
      await ensureSourceState(
        env
      );

      await continueActiveRun(
        env
      );

      return;
    }
  }
};
