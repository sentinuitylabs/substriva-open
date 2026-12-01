-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
CREATE TABLE IF NOT EXISTS community_observations (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL,
  observation_at TEXT,
  place_description TEXT NOT NULL,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('VEGETATION_TREATMENT','SIGNAGE','MAINTENANCE_ACTIVITY','OTHER')),
  observation_text TEXT NOT NULL,
  signage_state TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (signage_state IN ('VISIBLE','NOT_OBSERVED_ON_CHECKED_APPROACHES','PARTIAL_OR_UNCLEAR','UNKNOWN')),
  approaches_checked TEXT,
  wind_note TEXT,
  nearby_context TEXT,
  authority_name TEXT,
  authority_reference TEXT,
  contact_private TEXT,
  latitude_private REAL,
  longitude_private REAL,
  horizontal_accuracy_m REAL,
  public_lat_candidate REAL,
  public_lng_candidate REAL,
  moderation_state TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED' CHECK (moderation_state IN ('DRAFT','REVIEW_REQUIRED','NEEDS_MORE_INFO','APPROVED','REJECTED','ARCHIVED')),
  publication_state TEXT NOT NULL DEFAULT 'PRIVATE' CHECK (publication_state IN ('PRIVATE','PUBLIC','WITHDRAWN')),
  public_lat REAL,
  public_lng REAL,
  public_summary TEXT,
  authority_status TEXT CHECK (authority_status IN ('UNRESOLVED','LIKELY','CONFIRMED','ACKNOWLEDGED','CLARIFIED')),
  resolution_status TEXT CHECK (resolution_status IN ('OPEN','RESPONSE_RECEIVED','RESOLVED','ARCHIVED')),
  packet_json TEXT NOT NULL,
  packet_hash TEXT NOT NULL,
  published_at TEXT,
  resolved_at TEXT,
  CHECK (publication_state != 'PUBLIC' OR moderation_state = 'APPROVED'),
  CHECK (publication_state != 'PUBLIC' OR public_summary IS NOT NULL),
  CHECK (publication_state != 'PUBLIC' OR (public_lat IS NOT NULL AND public_lng IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_community_observations_review ON community_observations(moderation_state, received_at);
CREATE INDEX IF NOT EXISTS idx_community_observations_public ON community_observations(publication_state, published_at);
