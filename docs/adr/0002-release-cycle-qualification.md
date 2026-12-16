---
status: accepted
date: 2026-12-16
---

# Qualify every release by class and objective gates

Prism needs a repeatable qualification policy for its whole release cycle, not a one-off checklist for the first usable version. Every release is assigned a release class, and each class has an objective gate separating release-blocking defects from documented limitations and backlog; `0.1.0` is the first application of the pre-stable entry gate, while later feature, patch, stable, and emergency-patch releases tighten or narrow the same baseline. Release readiness must be checkable from repository evidence (commands, tests, package metadata, audit records), not from closing every subjective or situational edge case.

## Decision drivers

- Release classes differ in user expectations: `0.1.0` is a preview-quality CLI, while `1.0+` implies compatibility and a higher audit bar.
- Qualification must be reproducible and evidence-based, not manual judgment or a zero-findings-at-all-costs rule.
- Safety-critical outcomes (data loss, unmanaged content alteration, unguarded destructive writes, broken distribution) are never acceptable release debt at any class.
- Honest scope and known-limitations documentation is part of every publishable release.
- Low/info residuals include deliberate design trade-offs and platform-specific edge cases; they should be documented or accrued to backlog, not block unreasonably.

## Considered options

### Require zero open findings across every audit tier for every release

- Pros: Strongest possible evidence bar.
- Cons: Low and info findings include deliberate design trade-offs and platform-specific edge cases; reaching zero would encourage retagging or speculative fixes. It conflates subjective/situational edge cases with release safety and ignores release-class differences.

### Decide release readiness per release by manual judgment

- Pros: Flexible for a small project.
- Cons: Non-repeatable and hard to audit; later releases have no baseline for what "publishable" means or when a version bump is justified.

### Class-based qualification with shared P0 baseline (chosen)

- Pros: Repeatable and evidence-based; separates blockers from documented limitations and backlog; scales from `0.1.0` through `1.0+`; ties version bumps to declared change scope.
- Cons: Requires assigning every release a class and actively triaging medium findings (fix or explicitly reclassify with rationale). It is intentionally scoped to the documented CLI surface, not every possible edge case.

## Release classes and qualification gates

### Universal P0 baseline (all release classes)

All P0 items must pass on the release commit.

1. **Distribution and metadata truthfulness**
   - Set the package version to the target release; follow version bump rules below.
   - Version surfaces agree: package metadata, CLI `--version`, changelog/release notes, and any docs naming the current version.
   - Decide and document distribution (npm publish or private/local install). If publishing to npm, remove `"private": true` and provide `license`, appropriate `files`/`prepack` build wiring; verify contents with `npm pack --dry-run`.
   - Installation, usage, command, requirements, and known-limitations docs match the release; spec/plan pointers do not contradict the implemented state.
   - Include a license/ownership file when distributing publicly.
2. **Objective engineering gates**
   - `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, and `npm run build` all exit 0 with results recorded.
   - Any skipped test is documented as platform-conditional.
   - Packed-artifact smoke test: install the packed package in a temporary location and verify `prismctl --help`, `--version`, and a temporary-fixture workflow.
3. **Audit safety gate**
   - No open critical or high findings in the audited scope of the release.
   - Every open medium finding in the audited scope is either fixed with test evidence and a closure note, or explicitly reclassified/downgraded with rationale in release notes. No silent medium findings.
   - Audit snapshots remain immutable; post-fix verification uses new dated closure re-audit documents.
4. **Scope acceptance and truthfulness**
   - Changed behavior has tests; changed machines have closure verification or a recorded audit exception.
   - Usage errors exit 2 and runtime failures exit 1 consistently; CLI help and exit-code documentation match actual behavior.
   - Documented recovery behavior exists for known stuck states (for example, lock directory path in refusal errors and staging cleanup).

### Release-class specifics

| Release class                                              | Version bump rule                                                                                                        | Additional qualification                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pre-stable feature release (`0.x.0`, starting `0.1.0`)** | New features and breaking changes allowed between minors; assign the next `0.x.0` when scope is user-visible capability. | P0 baseline plus fixture-based core workflow acceptance for the documented CLI scope; P1 limitations section published. Audit gate applies to the full documented CLI scope (no unexplained critical/high/medium).                                                                  |
| **Pre-stable patch release (`0.x.y`, y > 0)**              | Backward-compatible fixes, docs, and reliability changes only; no new user-visible features or breaking behavior.        | P0 baseline plus regression test(s) for the fixed defect(s), audit closure for touched machines, and a delta-focused smoke test; full core acceptance re-run is optional when untouched scope is proven by tests/diff.                                                              |
| **Stable release (`1.0.0` and later minor/major)**         | SemVer: major for breaking changes, minor for backward-compatible features, patch for backward-compatible fixes.         | P0 baseline plus no open critical/high/medium across the full audit corpus (no unexplained medium exceptions), documented compatibility/deprecation policy for public CLI/JSON/manifest/lock surfaces, migration notes for breaking changes, and supported-platform smoke coverage. |
| **Emergency/security patch**                               | Patch bump for the supported line; document severity and affected versions.                                              | P0 engineering gates plus targeted security/regression tests, audit closure for the changed path, and packed-artifact smoke. Non-security documentation updates may be deferred only with an explicit note in the release record.                                                   |

## Version-bump eligibility

A change set is objectively eligible for a version bump when:

1. The declared release class matches the actual diff scope and breaking-change assessment.
2. All P0 requirements for that class pass and their results are recorded.
3. Behavior changes include tests, and affected audit machines have closure evidence or an explicitly accepted exception.
4. Changelog/release notes describe the change and any new or removed limitations.
5. The packed artifact passes the class-appropriate smoke test.

Not bump-blocking: P2 subjective or situational edge cases, documented P1 limitations, and low/info findings listed in known limitations unless the release class explicitly requires their closure.

## P1 — must-document, not release-blocking

- Supported platforms and Node version (`>=22.12.0`) plus known platform differences.
- Known limitations and accepted residuals: Phase 6 `ui`/`tui` stubs, deliberately scoped host roots, budget model assumptions, search provenance heuristics, partial-failure exit convention, accepted TOCTOU/race windows, and any residual low/info findings not fixed.
- Setup details: `PRISMCTL_HOME`/`--home`/`--library`, journal/snapshot locations, and manual recovery notes where applicable.

## P2 — explicit backlog, not release blockers

- Subjective UX polish, formatter aesthetics, additional conditional/nested/env-derived host roots, exhaustive YAML/frontmatter variants, performance tuning, full lock-file writing, every theoretical concurrent-process interleaving, and tests only reachable through exotic OS or injected-filesystem seams.

## Consequences

### Good

- Every version bump follows a class-specific, reproducible checklist and command evidence.
- Safety-critical defects block every class; documented low-risk residuals ship with honest limitations instead of delaying on subjective edge cases.
- `0.1.0` establishes the baseline; later releases tighten gates predictably toward `1.0`.

### Bad

- Every release requires class assignment and medium-finding triage (fix or explicit reclassification).
- The known-limitations section and compatibility policy become maintenance obligations and must stay accurate.
- Pre-stable releases may include documented limitations and breaking changes between minors; users expecting stability must wait for a stable release.

## Confirmation

Release compliance is checked on the release commit by:

- Confirming the release class and version bump against the diff and changelog/release notes.
- Running `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, and `npm run build` and recording exact results.
- Running the packed-artifact smoke flow and reviewing audit corpus findings against the class gate.

## More information

- [Prism v1 specification](../specs/skills-manager-v1.md)
- [Prism v1 implementation plan](../specs/skills-manager-v1-plan.md)
- [ADR-0001: Adopt `.agents/skills` as the Library](./0001-adopt-agents-skills-as-library.md)
- Revisit trigger: `0.1.0` is released, the distribution model changes, or the project begins preparing the `1.0.0` stability bar.
