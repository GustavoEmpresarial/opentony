# OpenTony Architecture Coupling Review

## Tight Coupling Found

- **Vendor-named env surface**  
  Core runtime still exposes many legacy `CLAUDE_*`, `OPENCLAUDE_*`, and external `ANTHROPIC_*` variables directly in app logic, docs, and tests.  
  This couples product branding to transport/runtime internals.

- **Repository and package identity drift**  
  Historical references to the previous project name appear in CI, docs, extension paths, and publish metadata.  
  This couples release/distribution behavior to stale project identity.

- **Provider and product naming mixed in one layer**  
  User-facing copy and low-level provider routing constants are interwoven in many files.  
  This makes brand changes risky because functional identifiers and UI labels move together.

- **Extension subproject still legacy-branded**  
  `vscode-extension/opentony-vscode` and related labels/themes should stay aligned with the current project name.  
  This creates a hard dependency between desktop UX branding and old package identity.

## Abstractions Proposed

- **Brand abstraction module**
  - Add a central `src/constants/brand.ts` with immutable values:
    - `productName`, `productCliName`, `productPackageName`, `productDocsUrl`.
  - Route all user-facing labels through this module.  
  - // refactored: decouple product naming from provider/runtime constants

- **Environment alias layer**
  - Add `src/services/env/aliases.ts` that resolves:
    - canonical OpenTony vars first (`TONY_*`)
    - legacy aliases second (`OPENCLAUDE_*`, `CLAUDE_*`) with deprecation warnings.
  - // refactored: preserve compatibility while removing hardcoded legacy identity

- **Provider capability registry**
  - Isolate provider-specific constants in `src/services/providers/registry.ts` and keep UI labels outside this layer.
  - // refactored: separate vendor contracts from product branding

- **Release identity constants**
  - Add reusable CI/release constants (repo slug, image name, npm package name) consumed by scripts/workflows.
  - // refactored: avoid legacy slug leakage across automation

- **Extension branding boundary**
  - Add extension metadata mapping (display name, command prefix, theme name) in one manifest.
  - Keep file/folder rename as a dedicated migration phase to reduce breakage.
  - // refactored: isolate extension branding migration from runtime logic

## Migration Plan (Safe Order)

1. Introduce brand/env alias abstractions without removing legacy paths.
2. Switch app copy and docs to OpenTony constants.
3. Migrate CI/package/release metadata.
4. Migrate extension identity.
5. Remove legacy aliases after one compatibility window.
