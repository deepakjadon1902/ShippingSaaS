# Backup and restore runbook

Status date: 2026-12-07. Local synthetic database backup/restore was rehearsed in Phase 23. Hostinger backup access and hosted restore have not been verified.

## What must be backed up

- MariaDB schema, migration history and all tenant/application rows.
- `shipping_label_assets.ciphertext` (`MEDIUMBLOB`) and `key_id`; label bytes are AES-256-GCM encrypted in the database, bound to tenant and label IDs with AAD.
- Database references to labels, shipments, jobs, notifications, financial evidence and audit records.
- Encryption keys are not in the database: retain current/previous label and courier key versions in a separate secret store with controlled backup access.
- Any future object-storage or filesystem asset must be listed separately with its path/bucket, encryption, integrity digest, retention and tenant scope.

## Local logical backup rehearsal

Use a dedicated synthetic schema and a private output directory. Do not run these commands against production in this phase.

```powershell
mariadb-dump --defaults-extra-file=<private-client.cnf> --protocol=tcp --host=127.0.0.1 --port=43306 --single-transaction --routines --events <synthetic_db> > <private-backup.sql>
mariadb --defaults-extra-file=<private-client.cnf> --protocol=tcp --host=127.0.0.1 --port=43306 -e "CREATE DATABASE <isolated_restore> ..."
mariadb --defaults-extra-file=<private-client.cnf> --protocol=tcp --host=127.0.0.1 --port=43306 <isolated_restore> < <private-backup.sql>
npm run db:migrate:status
```

The Phase 23 rehearsal restored synthetic counts (21 users, 1 order and 0 jobs) into an isolated local schema. Phase 24 also applied all 18 committed migrations to a fresh isolated local schema and confirmed `No difference detected` with `prisma migrate diff`.

## Restore verification

1. Pause external workers and disable provider/payment/email side effects.
2. Restore into a new isolated schema, never over the source first.
3. Check migration history, table counts, foreign keys, transaction rollback, tenant authorization and queue dedupe state.
4. Configure matching label/courier current and previous keys privately; download a synthetic encrypted label and verify AES-GCM authentication, byte length and tenant binding.
5. Compare restored application health/readiness and representative synthetic workflows.
6. Record recovery point/time and unresolved provider reconciliation before any cutover.

## Retention and orphan handling

Retain encrypted database backups according to an owner-approved policy, outside web roots. Expired labels are removed by bounded worker cleanup; orphan detection must be read-only first and tenant-scoped. Do not delete local assets or database rows as part of this phase.

## Current gaps

Hostinger backup export, restore destination, retention, encryption-key escrow and persistent storage behavior are unavailable. Hosted encrypted-label recovery is therefore a deployment blocker even though the local database-backed design and synthetic restore passed.
