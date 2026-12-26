import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { parseEnv } from "../src/config/env.js";
import { buildDatabaseOptions } from "../src/database/client.js";

const frontendOrigin = "https://shipping.example.test";
const appEnvironments = ["development", "test", "staging", "production"] as const;

function databaseUrl(host: string, query?: Record<string, string>) {
  const url = new URL(`mysql://app:placeholder@${host}:3306/shipping`);
  for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
  return url.toString();
}

function source(appEnv: (typeof appEnvironments)[number], url: string): NodeJS.ProcessEnv {
  return {
    APP_ENV: appEnv,
    DATABASE_URL: url,
    ...(appEnv === "staging" || appEnv === "production" ? { ALLOWED_ORIGINS: frontendOrigin } : {}),
  };
}

test("remote strict TLS without sslcert uses Node's default CA store", () => {
  const config = parseEnv(source("staging", databaseUrl("srv664.hstgr.io", { sslaccept: "strict" })));
  assert.equal(config.database?.tlsEnabled, true);
  assert.equal(config.database?.caPath, undefined);

  const options = buildDatabaseOptions(config.database!);
  assert.deepEqual(options.ssl, { rejectUnauthorized: true });
  assert.equal(options.minimumIdle, options.connectionLimit);
  assert.equal(options.idleTimeout, 0);

  // Construct the real Prisma adapter without connecting or authenticating.
  const adapter = new PrismaMariaDb(options);
  assert.equal(adapter.provider, "mysql");
});

test("remote strict TLS with sslcert loads the CA and keeps verification enabled", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "brajmart-tls-"));
  const caPath = join(directory, "trusted-server-ca.pem");
  const caContents = Buffer.from("-----BEGIN CERTIFICATE-----\nsynthetic-test-ca\n-----END CERTIFICATE-----\n");
  writeFileSync(caPath, caContents, { flag: "wx" });
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const url = databaseUrl("srv664.hstgr.io", { sslaccept: "strict", sslcert: caPath });
  const config = parseEnv(source("production", url));
  assert.equal(config.database?.tlsEnabled, true);
  assert.equal(config.database?.caPath, caPath);

  const options = buildDatabaseOptions(config.database!);
  assert.ok(options.ssl);
  assert.equal(options.ssl.rejectUnauthorized, true);
  assert.deepEqual(options.ssl.ca, readFileSync(caPath));

  const adapter = new PrismaMariaDb(options);
  assert.equal(adapter.provider, "mysql");
});

test("every non-loopback environment rejects a remote URL without strict TLS", () => {
  for (const appEnv of appEnvironments) {
    assert.throws(
      () => parseEnv(source(appEnv, databaseUrl("srv664.hstgr.io"))),
      /sslaccept=strict/,
      appEnv,
    );
  }
  assert.throws(() => buildDatabaseOptions({
    host: "srv664.hstgr.io",
    port: 3306,
    user: "app",
    password: "placeholder",
    database: "shipping",
    connectionLimit: 1,
    tlsEnabled: false,
  }), /Remote database connections require sslaccept=strict/);
});

test("invalid TLS modes, missing strict mode and unknown parameters are rejected", () => {
  assert.throws(
    () => parseEnv(source("staging", databaseUrl("srv664.hstgr.io", { sslaccept: "accept_invalid_certs" }))),
    /sslaccept=strict/,
  );
  assert.throws(
    () => parseEnv(source("staging", databaseUrl("srv664.hstgr.io", { sslcert: "trusted.pem" }))),
    /sslaccept=strict/,
  );
  assert.throws(
    () => parseEnv(source("staging", databaseUrl("srv664.hstgr.io", { sslaccept: "strict", unknown: "1" }))),
    /sslaccept=strict/,
  );
  assert.throws(
    () => parseEnv(source("staging", databaseUrl("srv664.hstgr.io", {
      sslaccept: "strict",
      rejectUnauthorized: "false",
    }))),
    /sslaccept=strict/,
  );
});

test("an unreadable sslcert fails closed before adapter creation", () => {
  const config = parseEnv(source("staging", databaseUrl("srv664.hstgr.io", {
    sslaccept: "strict",
    sslcert: join(tmpdir(), "brajmart-ca-file-that-does-not-exist.pem"),
  })));
  assert.throws(() => buildDatabaseOptions(config.database!), /CA certificate could not be read/);
});

test("loopback development database keeps plaintext as the existing default", () => {
  const config = parseEnv(source("development", databaseUrl("127.0.0.1")));
  assert.equal(config.database?.tlsEnabled, false);
  assert.equal(buildDatabaseOptions(config.database!).ssl, undefined);
});

test("loopback database may opt into strict TLS without a custom CA", () => {
  const config = parseEnv(source("test", databaseUrl("127.0.0.1", { sslaccept: "strict" })));
  assert.equal(config.database?.tlsEnabled, true);
  assert.deepEqual(buildDatabaseOptions(config.database!).ssl, { rejectUnauthorized: true });
});
