/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Build the upload request for /api/institution/connections/geojson from a parsed file and the uploader's
 * decisions. Used by the workspace import dialog and by the server tests, so both exercise the same path.
 *
 * Coordinates are sent in the SOURCE CRS; the server converts them by a recorded method. Ignored fields are
 * removed here and listed in the manifest; retained fields are sent exactly as read.
 */
import type { ParsedLayer } from './model';
import type { FieldMapping, ImportManifest } from './schema';

export interface UploadDecision {
  declaredWkid: number;
  /** True when the uploader accepted the CRS the file itself declared. */
  fromFileMetadata: boolean;
  mapping: FieldMapping[];
  displayName: string;
}

export interface FileFacts { name: string; bytes: number; sha256: string }

export function buildUploadRequest(layer: ParsedLayer, decision: UploadDecision, file: FileFacts) {
  const retained = decision.mapping.filter((m) => m.action === 'RETAIN').map((m) => m.source);
  const id = decision.mapping.find((m) => m.role === 'STABLE_ID')?.source ?? null;
  const display = decision.mapping.find((m) => m.role === 'DISPLAY_NAME')?.source ?? null;
  const features = layer.features.map((f) => ({
    type: 'Feature',
    geometry: f.geometry,
    properties: Object.fromEntries(retained.map((k) => [k, f.properties[k] ?? null])),
  }));
  const manifest: ImportManifest = {
    schema: 'substriva.import-manifest/1',
    source_format: layer.format,
    file_name: file.name,
    file_bytes: file.bytes,
    file_sha256: file.sha256,
    layer_name: layer.layerName,
    crs: {
      declared_wkid: decision.declaredWkid,
      evidence: decision.fromFileMetadata && layer.crs.state === 'IDENTIFIED' && layer.crs.wkid === decision.declaredWkid
        ? 'FILE_METADATA_CONFIRMED_BY_UPLOADER' : 'UPLOADER_DECLARATION',
      file_crs_name: layer.crs.name,
      file_crs_note: layer.crs.state === 'UNDETERMINED' ? layer.crs.reason : `Identified from ${layer.crs.basis.replaceAll('_', ' ').toLowerCase()}`,
    },
    fields: decision.mapping,
    ignored_fields: decision.mapping.filter((m) => m.action === 'IGNORE').map((m) => m.source),
    skipped: layer.skipped.slice(0, 200),
    skipped_total: layer.skipped.length,
    source_feature_total: layer.features.length + layer.skipped.length,
    warnings: layer.warnings,
  };
  return {
    display_name: decision.displayName,
    declared_crs: `EPSG:${decision.declaredWkid}`,
    id_property: id,
    display_property: display,
    geojson: { type: 'FeatureCollection', features },
    manifest,
  };
}

/** Rough size of the request body, so the dialog can say "too large" before sending. */
export const requestBytes = (body: unknown) => new TextEncoder().encode(JSON.stringify(body)).byteLength;
