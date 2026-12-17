# Concurrent edits during task deletion

## Symptom

Delete or Undo could remove changes that had reached the server while the desktop still showed the old task. Keeping subtasks could detach them even if deletion failed.

## Root cause

The desktop checked its local copy, then deleted by ID. Detaching children was a separate write.

## Fix

Both desktop layouts send the reviewed tree and related records to a single PostgreSQL function. It locks the tasks and related rows, checks the current data and rejects unreviewed work. It performs any detachment and the deletion under the caller's permissions in one transaction per root. A failed check rolls back that root. There is no fallback to deletion by ID. Apply the migration before distributing the client.

## Files changed

- [Migration](../infra/pdm-supabase/supabase/migrations/20261217000000_pm_delete_reviewed_task.sql) and [concurrency test](../infra/pdm-supabase/tests/guarded-task-delete.mjs)
- [Desktop data](../apps/desktop/src/modules/pm/lib/data.ts), [types](../packages/pm-ui/src/types.ts), [store](../apps/desktop/src/modules/pm/lib/pmStore.ts) and [writes](../apps/desktop/src/modules/pm/lib/mutations.ts)
- [Undo](../apps/desktop/src/next/projects/actions.tsx), [comparison](../apps/desktop/src/next/projects/model/duplicate.ts), [dialog](../apps/desktop/src/next/projects/parts/Sheets.tsx) and [harness](../apps/desktop/uiharness/app/rpc.js)
- [Mutation tests](../apps/desktop/src/modules/pm/lib/__tests__/mutations.test.ts) and [store tests](../apps/desktop/src/modules/pm/lib/__tests__/pmStore.safety.test.ts)
