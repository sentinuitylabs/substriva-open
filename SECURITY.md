# Security policy

## Reporting a vulnerability

Please report suspected vulnerabilities **privately** by email to **substriva@gmail.com** with the subject line `SECURITY: <short summary>`. Do not open a public issue for a security problem.

Include, where you can:

- the affected component, route or file, and the version or commit;
- steps to reproduce, and the impact you believe it has;
- whether the issue is already public or being exploited.

Do not include real credentials, personal information or third-party environmental records in a report. If you need to share sensitive material, ask for a secure channel first.

## What to expect

- Acknowledgement within **5 business days**.
- An initial assessment and, where confirmed, a planned fix or mitigation, shared with you before public disclosure.
- Credit in the release notes if you would like it.

This is a small, independently maintained project. There is **no bug bounty** and no guaranteed response time beyond the acknowledgement above. Please allow reasonable time for a fix before disclosure; 90 days is the default.

## Scope

In scope: code in this repository, including the identity boundary (`src/institution/identity.ts`), tenant scoping, review and publication controls, public APIs and the corrections and community-evidence intake.

Out of scope: denial of service by volume, social engineering, third-party services (Cloudflare, identity providers, GIS hosts), and any deployment you do not operate or have permission to test.

## Deployers

Each organisation that hosts Substriva is responsible for its own deployment: secrets, Cloudflare Access policies, WAF and rate-limit rules, backups and patching. See `docs/SELF_HOSTING.md`. Making code open source does not make it secure; review, testing and timely updates do.
