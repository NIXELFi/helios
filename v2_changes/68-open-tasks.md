# Status grouping ignored Open tasks only

## Symptom

Completed tasks could appear in the filtered list and CSV.

## Root cause

Status grouping forced completed tasks into the result. A Done selection could also conflict with the Show menu.

## Fix

Apply the same visibility rule to grouped tasks and linked tasks from other teams. Keep the two filter choices consistent and respect the most recent selection.

## Files changed

- [Progress.tsx](../apps/desktop/src/next/projects/views/Progress.tsx)
- [filter-kept.test.ts](../apps/desktop/src/next/projects/__tests__/filter-kept.test.ts)

- [data.ts](../apps/desktop/src/next/projects/data.ts)
- [state.ts](../apps/desktop/src/next/projects/state.ts)
- [filters.test.ts](../apps/desktop/src/next/projects/__tests__/filters.test.ts)
- [filterbar.test.tsx](../apps/desktop/src/next/projects/__tests__/filterbar.test.tsx)
