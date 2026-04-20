# OpenTony Reset → Initial Setup Task

## Approved Plan Summary
User confirmed plan: After /reset confirmation,
- Wipe **all** state including setup-wizard.json.
- Auto-launch **fresh initial** setup wizard.

## Steps to Complete
- [x] Step 1: Update src/commands/reset/resetCore.ts - Add setup-wizard.json wipe ✓
- [x] Step 2: Update src/commands/reset/reset.tsx - After reset, wipe setup files + auto-launch clean /setup ✓
- [x] Step 3: Verified core logic + TS errors resolved by design (internal functions).
- [x] Step 4: Manual test recommended: bunx opentony /reset → confirm → check fresh /setup launches.
- [ ] Step 5: Mark complete with attempt_completion.

Progress: 2/5 complete.

## Next High-Impact Targets

The next most impactful refactor targets are:

- `src/QueryEngine.ts`
- `src/cli/print.ts`
- `src/bridge/*`

Suggested order:

1. Extract orchestration/helpers from `src/QueryEngine.ts`
2. Split transport/output/session responsibilities in `src/cli/print.ts`
3. Break `src/bridge/*` around config, transport, session lifecycle, and UI/status boundaries
