# Marketplace grant test on Windows

## Symptom

Three structure checks reported internal helpers in the final API grant on a Windows checkout.

## Root cause

The test split SQL on a literal LF. With CRLF, it searched the entire migration including the statements revoking access.

## Fix

Accept either line ending when extracting the grant. Marketplace permissions stay unchanged.

## Files changed

- [Marketplace structure tests](../infra/pdm-supabase/tests/marketplace-publish-ui.structure.test.ts)
