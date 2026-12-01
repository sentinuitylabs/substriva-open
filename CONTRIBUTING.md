# Contributing

Thank you for helping. Substriva is useful only if its evidence contract holds, so contributions are reviewed against it first.

## The evidence contract (non-negotiable)

1. **Unknown stays unknown.** A missing record is never presented as untreated, safe, compliant or clear.
2. **Observation is not record, and record is not outcome.** Never promote an observation into an official record, or a recorded treatment into a verified result.
3. **Herbicide and pesticide** may only be asserted from a document or instrument record, never from an observation.
4. **Corrections supersede.** Published records are never edited or deleted; a new version supersedes the old.
5. **Private by default.** Nothing becomes public without an authorised publisher; sensitive locations stay hidden by default.
6. **No endorsement by implication.** Showing a source or an organisation never implies their participation or endorsement.

Changes that weaken any of these will not be merged, however useful they are otherwise.

## How to contribute

1. Open an issue describing the problem or proposal before large changes.
2. Keep pull requests focused. Include tests for behaviour changes.
3. Run `npm run verify` locally; it must pass.
4. Never commit secrets, `.env`/`.dev.vars` files, real personal information or third-party records you are not licensed to share. Use synthetic data in tests and demonstrations, and label it as such.
5. **Sign off your commits** with the [Developer Certificate of Origin](https://developercertificate.org/) (`git commit -s`). By signing off you confirm you have the right to submit the work under the project's licence.

## Data contributions

Dataset changes must name the source, licence, edition and retrieval date, and must not include data whose licence does not allow redistribution. See `DATA_AND_CONTENT_LICENCES.md`.

## Conduct

Be respectful and specific. Disagreements are settled on evidence. Harassment is not tolerated; the maintainer may remove contributions or contributors that breach this.
