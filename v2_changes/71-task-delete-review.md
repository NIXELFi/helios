# Delete could include an unseen subtask

## Symptom

A task moved under a parent after confirmation opened could be deleted without appearing in the dialog.

## Root cause

The list was frozen on opening while deletion used the current tree.

## Fix

Recheck the displayed tasks and parent relationships against local state before each delete. Stop and ask for a fresh review on changes, accounting for earlier successful deletes in the same batch.

## Files changed

- [Sheets.tsx](../apps/desktop/src/next/projects/parts/Sheets.tsx)
- [actions.test.tsx](../apps/desktop/src/next/projects/__tests__/actions.test.tsx)
