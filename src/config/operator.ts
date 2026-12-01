/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Operator facts shown on the trust pages. Only the owner can supply them (docs/diligence/OPERATOR_FACTS_REQUIRED.md),
 * so they come from build configuration and are never guessed. When one is absent the pages say so plainly.
 * Defaults verified on the Australian Business Register (ABN Lookup) on 24 Nov 2026: ABN 75 323 236 742,
 * Individual/Sole Trader, business name SUBSTRIVA registered 6 Oct 2026.
 */
const env = import.meta.env;
const contact = env.VITE_CONTACT_EMAIL ?? 'substriva@gmail.com';

export const OPERATOR = {
  /** Legal operating entity, e.g. "Example Pty Ltd". */
  entity: env.VITE_OPERATOR_ENTITY ?? 'Zaak Cameron Nicholls, an individual operating under the registered business name SUBSTRIVA',
  abn: env.VITE_OPERATOR_ABN ?? '75 323 236 742',
  contact,
  privacy: env.VITE_PRIVACY_CONTACT_EMAIL ?? contact,
  security: env.VITE_SECURITY_CONTACT_EMAIL ?? contact,
  pilot: env.VITE_PILOT_CONTACT_EMAIL ?? "substriva@gmail.com",
};

export const operatorLine = () =>
  OPERATOR.entity
    ? `Substriva is operated by ${OPERATOR.entity}${OPERATOR.abn ? ` (ABN ${OPERATOR.abn})` : ''}.`
    : 'The legal entity that operates Substriva, and its ABN, will be stated here before any institutional agreement is signed.';
