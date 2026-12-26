# Vault showed links from the previous selection

## Symptom

Switching parts or assemblies briefly left the previous links clickable. A failed child lookup could label parts missing.

## Root cause

The hooks kept the previous results while fetching and ignored child name lookup errors.

## Fix

Match each result to the active selection and client before displaying it. Page child references and look up names in batches, surfacing errors separately from missing files.

## Files changed

- [useReferences.ts](../apps/desktop/src/modules/vault/data/useReferences.ts)
- [whereUsedPaging.test.ts](../apps/desktop/src/modules/vault/data/__tests__/whereUsedPaging.test.ts)
