# Vault could miss an assembly during quick delete

## Symptom

A current assembly could be absent from Used in, allowing quick delete without confirmation.

## Root cause

The initial reference query stopped at the server row limit before filtering historical versions.

## Fix

Read every page in primary-key order. A failed page stops the check so the user sees a confirmation instead of an empty result.

## Files changed

- [useReferences.ts](../apps/desktop/src/modules/vault/data/useReferences.ts)
- [whereUsedPaging.test.ts](../apps/desktop/src/modules/vault/data/__tests__/whereUsedPaging.test.ts)
