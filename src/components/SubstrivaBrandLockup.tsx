/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import type { HTMLAttributes } from 'react';

type Props = HTMLAttributes<HTMLSpanElement> & {
  compact?: boolean;
  showTagline?: boolean;
};

/**
 * Canonical Substriva identity renderer.
 * The 6 Oct 2026 Veo master is the canonical production identity.
 * All site surfaces render the exact approved raster; no crop, redraw or duplicate tagline.
 */
export function SubstrivaBrandLockup({
  className = '',
  compact = false,
  showTagline = true,
  ...props
}: Props) {
  return (
    <span
      className={`substriva-lockup${compact ? ' substriva-lockup--compact' : ''}${className ? ` ${className}` : ''}`}
      {...props}
    >
      <img
        className="substriva-brand-logo"
        src="/brand/substriva-logo-master-20261006.png?v=cc92847c"
        alt="Substriva"
        decoding="async"
      />
      {showTagline ? (
        <span className="substriva-lockup__tagline" aria-hidden="true">
          Land, made legible.
        </span>
      ) : null}
    </span>
  );
}
