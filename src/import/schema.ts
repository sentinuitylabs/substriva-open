/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Incoming field -> Substriva field mapping, and the import manifest that records it.
 *
 * Every source field gets an explicit action: RETAIN (kept as a source attribute, optionally also used for a
 * Substriva role) or IGNORE (deliberately not stored, and listed as such). There is no third, silent outcome.
 * Suggestions are made from field names and value uniqueness, but the uploader reviews every row.
 */
import type { ImportFormat, ParsedLayer, SourceField } from './model';
import type { ValidationFlag } from './validate';

export type FieldRole = 'DISPLAY_NAME' | 'STABLE_ID' | 'SOURCE_EDITED_AT' | 'FEATURE_KIND';
export type FieldAction = 'RETAIN' | 'IGNORE';

export const ROLE_LABEL: Record<FieldRole, string> = {
  DISPLAY_NAME: 'Feature name',
  STABLE_ID: 'Stable feature id (unique)',
  SOURCE_EDITED_AT: 'Last edited in your GIS',
  FEATURE_KIND: 'Feature type (e.g. garden bed, reserve)',
};

export interface FieldMapping { source: string; type: string; action: FieldAction; role: FieldRole | null }

/** Name patterns per role, MOST preferred first: a council asset id beats a storage row id (fid / objectid). */
const SUGGEST: Record<FieldRole, RegExp[]> = {
  STABLE_ID: [/^(asset_?id|assetid|asset_?no|asset_?num(ber)?)$/i, /^(gis_?id|feature_?id|site_?id|uid|guid|global_?id)$/i,
              /^(objectid|object_?id|fid|id)$/i],
  DISPLAY_NAME: [/^(name|site_?name|reserve_?name|asset_?name|park_?name|feature_?name)$/i, /^(label|title)$/i, /^(description|desc)$/i],
  SOURCE_EDITED_AT: [/^(last_?edit(ed)?(_?date)?|edit_?date|editdate|date_?modified|modified|updated(_?at)?)$/i],
  FEATURE_KIND: [/^(asset_?type|feature_?type|site_?kind|asset_?class)$/i, /^(type|category|class)$/i],
};

/** A stable id must be present and unique on every feature that will be stored. */
export function isUniqueAndComplete(layer: ParsedLayer, field: string): boolean {
  const seen = new Set<string>();
  for (const f of layer.features) {
    const v = f.properties[field];
    if (v === null || v === undefined || v === '') return false;
    const k = String(v);
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return layer.features.length > 0;
}

export function suggestMapping(layer: ParsedLayer): FieldMapping[] {
  const chosen = new Map<string, FieldRole>();
  for (const role of ['STABLE_ID', 'DISPLAY_NAME', 'SOURCE_EDITED_AT', 'FEATURE_KIND'] as FieldRole[]) {
    pick: for (const pattern of SUGGEST[role]) {
      for (const f of layer.fields) {
        if (chosen.has(f.name) || !pattern.test(f.name)) continue;
        if (role === 'STABLE_ID' && !isUniqueAndComplete(layer, f.name)) continue;
        chosen.set(f.name, role);
        break pick;
      }
    }
  }
  return layer.fields.map((f: SourceField) => ({ source: f.name, type: f.type, action: 'RETAIN', role: chosen.get(f.name) ?? null }));
}

/** Problems that block committing this mapping. Empty array = valid. */
export function mappingProblems(layer: ParsedLayer, mapping: FieldMapping[]): string[] {
  const out: string[] = [];
  const names = new Set(layer.fields.map((f) => f.name));
  const covered = new Set(mapping.map((m) => m.source));
  for (const n of names) if (!covered.has(n)) out.push(`Field "${n}" has no decision. Choose retain or ignore.`);
  for (const m of mapping) if (!names.has(m.source)) out.push(`Field "${m.source}" is not in the file.`);
  const roles = mapping.filter((m) => m.role);
  for (const r of new Set(roles.map((m) => m.role))) if (roles.filter((m) => m.role === r).length > 1) out.push(`Only one field can be the ${ROLE_LABEL[r!].toLowerCase()}.`);
  for (const m of roles) if (m.action !== 'RETAIN') out.push(`"${m.source}" is used as ${ROLE_LABEL[m.role!].toLowerCase()}, so it must be retained.`);
  const id = mapping.find((m) => m.role === 'STABLE_ID');
  if (id && !isUniqueAndComplete(layer, id.source)) out.push(`"${id.source}" is not present and unique on every feature, so it cannot be the stable id.`);
  if (mapping.filter((m) => m.action === 'RETAIN').length > MAX_RETAINED_FIELDS) out.push(`At most ${MAX_RETAINED_FIELDS} fields can be retained.`);
  return out;
}

export const MAX_RETAINED_FIELDS = 200;
/** Per-value storage cap. Values longer than this are shortened and COUNTED in the import record. */
export const MAX_ATTRIBUTE_CHARS = 10_000;

export interface ImportManifest {
  schema: 'substriva.import-manifest/1';
  source_format: ImportFormat;
  file_name: string;
  file_bytes: number;
  /** SHA-256 of the original file, computed in the uploader's browser. The file itself is not stored by Substriva. */
  file_sha256: string;
  layer_name: string;
  crs: {
    declared_wkid: number;
    /** Where the declaration came from: the file's own metadata (confirmed by the uploader), or the uploader alone. */
    evidence: 'FILE_METADATA_CONFIRMED_BY_UPLOADER' | 'UPLOADER_DECLARATION';
    file_crs_name: string | null;
    file_crs_note: string | null;
  };
  fields: FieldMapping[];
  ignored_fields: string[];
  skipped: { index: number; reason: string }[];
  skipped_total: number;
  source_feature_total: number;
  warnings: string[];
}

export interface ServerImportRecord extends ImportManifest {
  /** Added by the server: what it verified and did. */
  received_at: string;
  received_payload_sha256: string;
  projection_step: string | null;
  validation: { feature_id: string; flags: ValidationFlag[] }[];
  validation_flag_totals: Partial<Record<ValidationFlag, number>>;
  attribute_values_shortened: number;
}
