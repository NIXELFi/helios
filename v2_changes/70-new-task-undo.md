# New task Undo could discard edits

## Symptom

Undo could immediately delete a task after another person changed its relationships or fields.

## Root cause

The new task form checked only a subset of editable values.

## Fix

Reuse the copy comparison and ask for confirmation if the local task or its relationships have changed.

## Files changed

- [Sheets.tsx](../apps/desktop/src/next/projects/parts/Sheets.tsx)
- [actions.test.tsx](../apps/desktop/src/next/projects/__tests__/actions.test.tsx)
