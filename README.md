# BrajMart Shipping SaaS

The project has two independent npm applications. The frontend uses the versioned Express API for service status and authentication. The API uses Prisma ORM 7 and MariaDB.

## Local setup

Use Node.js 24 LTS with a current security patch and npm. Copy each application's `.env.example` to a local `.env` to override defaults.

```sh
npm --prefix backend ci
npm --prefix frontend ci
```

Provision a dedicated MariaDB development database and user. Set `DATABASE_URL` in `backend/.env` to `mysql://USER:ENCODED_PASSWORD@127.0.0.1:3306/DATABASE`. phpMyAdmin can create and inspect the schema account. Set `MIGRATION_DATABASE_URL` when the migration user is separate. Apply the committed migration locally.

```sh
npm --prefix backend run db:migrate:deploy
```

In separate terminals, run the backend and frontend.

```sh
npm --prefix backend run dev
npm --prefix frontend run dev
```

Open `http://127.0.0.1:5173` for the public website. Service status is at `/status`, the client portal at `/app`, and the platform portal at `/admin`. The default backend port is 4000. The Vite proxy reads `DEV_API_TARGET` and the backend origin allowlist must contain the actual frontend origin. The status screen displays the API and database results independently.

Use `/register` to create an owner identity and `/login` to sign in. The backend uses the latest applied migration as its readiness baseline. Email and Google are optional local integrations. See [authentication configuration and provider testing](docs/authentication.md) for setup.

After email verification, use `/businesses` to create or select a business and manage its team. Platform roles are provisioned through the server CLI. See [tenant lifecycle and permissions](docs/tenancy.md).

## Verification

```sh
npm run typecheck
npm run build
npm run lint
npm test
npm --prefix frontend exec -- playwright install chromium
npm run test:browser
```

For positive readiness and database tests, use a dedicated local MariaDB database ending in `_test`. Apply the migration using that database's URL and set `TEST_DATABASE_URL` for the suite. Run `npm --prefix backend run test:db` after client generation. Browser tests can use an installed Chrome instead when `PLAYWRIGHT_CHANNEL=chrome` is set. See [verification details](docs/testing.md).

Run `npm --prefix backend run test:auth` with the same migrated test database. This suite captures email in memory and exercises OAuth state and linking against a local provider fixture.

Run `npm --prefix backend run test:billing` for the MariaDB and Razorpay protocol checks. The optional Playwright checkout fixture uses `BILLING_BROWSER_FIXTURE=1` and a migrated loopback database. The compiled background processor is `npm --prefix backend run billing:process`. See the [billing deployment and Test Mode procedure](docs/deployment.md#phase-6-billing).

Run `npm --prefix backend run test:orders` against the migrated loopback test database. The order and import portal is available to eligible business members. The same compiled worker handles billing and import jobs through `npm --prefix backend run jobs:process`. See the [Phase 7 report](docs/phase-reports/phase-7.md).

## Project references

- [Phase 1 report](docs/phase-reports/phase-1.md)
- [Phase 2 report](docs/phase-reports/phase-2.md)
- [Phase 3 report](docs/phase-reports/phase-3.md)
- [Phase 4 report](docs/phase-reports/phase-4.md)
- [Phase 5 report](docs/phase-reports/phase-5.md)
- [Phase 6 report](docs/phase-reports/phase-6.md)
- [Phase 7 report](docs/phase-reports/phase-7.md)
- [Phase 8 report](docs/phase-reports/phase-8.md)
- [Architecture and roadmap](docs/architecture.md)
- [API documentation](docs/api-documentation.md)
- [Hostinger deployment](docs/deployment.md)
