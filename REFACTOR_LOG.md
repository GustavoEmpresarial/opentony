## Refactor Log

This log captures refactors applied in non-JS/TS files where inline `// refactored: ...` comments are not valid syntax.

- `README.md`: refactored brand references, links, and user-facing naming from the previous project wording to OpenTony wording.
- `package.json`: refactored repository URL and keyword branding to OpenTony.
- `.env.example`: refactored user-facing documentation text to OpenTony while preserving technical env var compatibility.
- `.env.example`: refactored project-specific env variable examples from `OPENCLAUDE_*` to `OPENTONY_*`.
- `.github/workflows/release.yml`: refactored repository checks and smoke image tags to OpenTony naming.
- `docs/advanced-setup.md`: refactored project naming, clone/install commands, and user-facing phrasing to OpenTony.
- `docs/litellm-setup.md`: refactored user-facing naming to OpenTony.
- `docs/quick-start-mac-linux.md`: refactored product/package/command names to OpenTony.
- `docs/quick-start-windows.md`: refactored product/package/command names to OpenTony.
- `docs/non-technical-setup.md`: refactored user-facing product naming and command examples.
- `docs/playbook.md`: refactored profile filename/path examples and product naming.
- `docs/android-install.md`: refactored clone/build/runtime commands and product naming to OpenTony.
- `.github/ISSUE_TEMPLATE/bug_report.md`: refactored issue template naming to OpenTony.
- `.github/ISSUE_TEMPLATE/feature_request.md`: refactored issue template naming to OpenTony.
- `.github/ISSUE_TEMPLATE/config.yml`: refactored discussion link/name to OpenTony.
- `docs/refactor-architecture-review.md`: added coupling analysis and decoupling proposals for legacy project/OpenAI/Anthropic ties.
- `src/utils/settings/types.ts`: refactored legacy "Claude" wording in settings descriptions and added inline `// refactored: ...` comments.
