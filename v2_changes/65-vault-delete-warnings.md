# Vault deletion warnings could be missing

## Symptom

Bulk delete hid assembly usage, and single-file confirmation could run before checks finished.

## Root cause

The confirmation only displayed usage for one file and allowed submission while reading.

## Fix

Check up to three files at once, name affected parts and assemblies, and flag failed checks. Keep Cancel available while the checks run.

## Files changed

- [Lines.tsx](../apps/desktop/src/next/vault/Lines.tsx)
- [deadEnds.test.tsx](../apps/desktop/src/next/vault/__tests__/deadEnds.test.tsx)
