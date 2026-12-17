# Secret management and release boundaries

Status date: 2026-12-07. No real secret was added or rotated in Phase 24.

## Storage policy

1. Local development uses ignored `backend/.env` and `frontend/.env` files copied from checked-in examples. `.env`, `.env.*`, private keys, dumps, uploads and backups are ignored by `.gitignore`; only `*.example` files are tracked.
2. Staging and production values must be entered independently into the selected hosting secret/environment store. The API and worker receive backend secrets; the frontend build receives only its public API origin.
3. Migration credentials are separate from the application identity where grants permit. `SHADOW_DATABASE_URL` is development-only and must be absent from hosted environments.
4. Keep current and previous courier/label key versions only for a planned rotation window. Retain encrypted backups and key metadata under separate access controls; never print key material.
5. `AUTH_SECRET`, database passwords, OAuth client secrets, mail/API keys, payment keys, webhook secrets and encryption keys are secrets even when their names appear in documentation.

## Generation and entry

Generate values locally or in a password manager, then enter them into the private environment editor. For example, a 32-byte hex secret can be generated with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`; do not commit the output. Enter each environment separately and verify the configured origin/database name without exposing the password.

Before a hosted start, run the compiled API with the private environment and confirm that blank/invalid `AUTH_SECRET`, `DATABASE_URL`, `ALLOWED_ORIGINS`, OAuth, mail and vault combinations fail before listening; the public bundle contains no backend secret names or values; logs contain request IDs and safe error codes, not credentials, cookies, raw payment bodies, provider payloads or key material; and live payments, couriers and email remain disabled.

## Incident and rotation

- If a value may have been exposed, replace it in the private store, update API and worker consumers, revoke the old value and record the rotation privately.
- For auth signing material, plan session invalidation. For label/courier vaults, deploy current/previous keys, verify old and new reads, re-encrypt within retention and then retire the old key.
- For webhook secrets, use the documented dual-secret window, test replay rejection and revoke the old secret after provider confirmation.
- Do not rotate existing credentials as part of this phase without explicit authorization.

## Evidence boundary

Phase 24 found only placeholders and synthetic test URLs in source scans and zero private-name matches in `frontend/dist`. This is a local scan, not a hosted secret-store audit; repeat it after private staging values are entered.
