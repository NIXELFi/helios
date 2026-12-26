# Duplicate Undo could erase new task relationships

## Symptom

An Undo could remove a teammate’s dependencies or secondary team assignments.

## Root cause

The comparison skipped additional teams and both ends of dependencies.

## Fix

Compare all team memberships and block Undo when a dependency or build record touches a copied task. The [server guard](72-guarded-task-delete.md) checks for concurrent edits.

## Files changed

- [duplicate.ts](../apps/desktop/src/next/projects/model/duplicate.ts)
- [actions.tsx](../apps/desktop/src/next/projects/actions.tsx)
- [duplicate.test.ts](../apps/desktop/src/next/projects/__tests__/duplicate.test.ts)
