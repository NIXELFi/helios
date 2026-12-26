# CFD test timed out on first visit

## Symptom

The first design lookup could fail in the desktop test suite.

## Root cause

Loading the CFD module used most of the sidebar lookup timeout.

## Fix

Wait for dynamic imports and the React render before looking up the design. The test still checks the saved design and run settings.

## Files changed

- [gaps.test.tsx](../apps/desktop/src/next/__tests__/gaps.test.tsx)
