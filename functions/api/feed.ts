/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * The citable feed.
 *
 * Every published claim, with the chain a journalist or an officer needs to
 * check it themselves:
 *
 *   SOURCE -> DATE -> RETRIEVED -> VERSION -> CLAIM -> LIMITATION
 *
 * Searches that found nothing are included, deliberately. A feed that only
 * carries hits lets a reader mistake our silence for an absence in the world,
 * which is the one misreading this project exists to prevent.
 *
 * There is no summary field and there will not be one. Nothing in this payload
 * is generated prose; every string was either copied from a source or written
 * by the reviewer whose name is on the record.
 */

import records from '../../data/records.json';
import sources from '../../data/sources.json';
import councils from '../../data/councils.json';
import sourceChecks from '../../data/source_checks.json';
import projects from '../../data/regeneration_projects.json';

interface SourceLike {
  id: string;
  title: string;
  publisher: string;
  url: string;
  publication_date: string | null;
  retrieved_at: string;
  content_hash: string;
  source_type: string;
}

interface RecordLike {
  id: string;
  place_id: string;
  manager_id: string | null;
  claim: string;
  claim_type: string;
  evidence_class: string;
  source_ids: string[];
  freshness_class: string;
  status: string;
  known: string[];
  unknown: string[];
  created_at: string;
  superseded_by: string | null;
}

const LICENCE = 'CC BY 4.0. Attribute to Substriva and link to the underlying source.';

const LIMITATION_NOTICE =
  'A manager with no records in this feed has either not been searched yet or was searched without result. That is a fact about this index, not about the land, its treatment or the conduct of the manager.';

export const onRequestGet: PagesFunction = async () => {
  const allSources = sources as unknown as SourceLike[];
  const byId = new Map(allSources.map((s) => [s.id, s]));

  const published = (records as unknown as RecordLike[])
    .filter((r) => r.status === 'published')
    .map((r) => ({
      id: r.id,
      claim: r.claim,
      claim_type: r.claim_type,
      evidence_class: r.evidence_class,
      manager_id: r.manager_id,
      place_id: r.place_id,
      version: {
        created_at: r.created_at,
        superseded_by: r.superseded_by,
        status: r.status,
      },
      establishes: r.known,
      does_not_establish: r.unknown,
      freshness: r.freshness_class,
      sources: r.source_ids.map((id) => {
        const s = byId.get(id);
        return s
          ? {
              title: s.title,
              publisher: s.publisher,
              url: s.url,
              published: s.publication_date,
              retrieved: s.retrieved_at,
              content_hash: s.content_hash,
              source_type: s.source_type,
            }
          : { unresolved_source_id: id };
      }),
    }));

  const body = {
    feed: 'substriva.public-land-evidence',
    version: '0.2',
    generated_at: new Date().toISOString(),
    licence: LICENCE,
    limitation: LIMITATION_NOTICE,
    counts: {
      managers_indexed: (councils as unknown[]).length,
      source_checks: (sourceChecks as unknown[]).length,
      // Computed per request from recheck_due; search dates are never altered (gate repair, 20 Oct 2026).
      source_checks_overdue: (sourceChecks as { recheck_due?: string | null }[]).filter(
        (c) => !!c.recheck_due && new Date(c.recheck_due).getTime() < Date.now(),
      ).length,
      published_records: published.length,
      regeneration_projects: (projects as unknown[]).length,
    },
    records: published,
    source_checks: sourceChecks,
    regeneration_projects: projects,
  };

  return new Response(JSON.stringify(body, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=900',
      'Access-Control-Allow-Origin': '*',
    },
  });
};
