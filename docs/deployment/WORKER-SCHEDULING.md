# Worker and scheduling runbook

Status date: 2026-12-07. Worker behavior is locally verified; host worker and cron capability is not verified.

## Queue separation

`backend/dist/scripts/process-billing.js` is a finite worker entrypoint. It accepts `--queue=general`, `--queue=tracking` or `--queue=communications` and otherwise processes all queues. It claims MariaDB jobs atomically, uses a lease/claim token, bounds each invocation at 20 jobs and approximately 45 seconds, records attempts and dead letters, and disconnects Prisma on exit. It never exposes an unauthenticated public trigger.

- General: billing, imports, courier maintenance/operations, labels, finance and cleanup.
- Tracking: discovery, polling, signed webhook processing and scheduled sweep.
- Communications: in-app notification and email delivery/stale handling.

## Tracking schedules

Durable `automation_schedules` rows use `Asia/Kolkata` wall time:

| Business time | UTC cron equivalent | Application key |
| --- | --- | --- |
| 09:00 Asia/Kolkata | 03:30 UTC | `tracking-poll-asia-kolkata-0900` |
| 18:00 Asia/Kolkata | 12:30 UTC | `tracking-poll-asia-kolkata-1800` |

The worker computes the next occurrence with timezone-aware code, locks each schedule row, deduplicates the schedule job key and bounds catch-up. Local tests explicitly cover both times.

## Hosted invocation pattern

Only after Hostinger confirms cron syntax, UTC timezone, command length, overlap behavior, maximum run time and private environment loading should the operator configure separate scheduled commands. Use absolute paths shown by hPanel and a private environment store, for example:

```text
node --env-file=<private-backend-env> <backend-root>/dist/scripts/process-billing.js --queue=general
node --env-file=<private-backend-env> <backend-root>/dist/scripts/process-billing.js --queue=tracking
node --env-file=<private-backend-env> <backend-root>/dist/scripts/process-billing.js --queue=communications
```

Suggested tracking cron times are `30 3 * * *` and `30 12 * * *` in UTC. General/communications cadence remains an account-capacity decision; do not assume `*/5 * * * *` is available until verified.

## Recovery and monitoring

Monitor worker heartbeat age, oldest due job, lease expiry, dead-letter count, attempt failures, schedule last outcome and queue duration. A killed process must leave a recoverable lease; a retry must be idempotent; an ambiguous courier/payment mutation must remain under reconciliation rather than blind replay. Record stdout/stderr to a private log sink with correlation IDs and sanitized error codes.

## Host gap

No Hostinger worker process, cron task, restart, overlap, timeout or monitoring evidence exists. If long-running workers are unavailable, use finite authenticated cron invocations only after confirming execution limits; never replace the durable queue with in-memory timers.
