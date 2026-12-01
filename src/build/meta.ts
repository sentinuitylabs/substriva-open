/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/** Build identity shown in the demo footer. Values are injected by Vite at build time. */
export interface BuildMeta { ref: string; builtAt: string }

export const BUILD: BuildMeta = {
  ref: (import.meta.env.VITE_BUILD_REF as string | undefined) ?? 'local',
  builtAt: (import.meta.env.VITE_BUILD_AT as string | undefined) ?? 'unknown',
};

export function buildLabel(build: BuildMeta): string {
  return build.builtAt === 'unknown' ? build.ref : `${build.ref} · ${build.builtAt.slice(0, 10)}`;
}
