# Duplicate reported a saved task as missing

## Symptom

Retrying a partially saved copy could create another task.

## Root cause

A co-owner or team write could fail after the task was created. Duplicate counted only full successes.

## Fix

Count the committed task, record confirmed relationships for Undo, and show the partial failure even on the last copy.

## Files changed

- [pmStore.ts](../apps/desktop/src/modules/pm/lib/pmStore.ts)
- [actions.tsx](../apps/desktop/src/next/projects/actions.tsx)
- [actions.test.tsx](../apps/desktop/src/next/projects/__tests__/actions.test.tsx)
