import { readFileSync } from "node:fs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import type { DatabaseConfig } from "../config/env.js";
import { ConfigurationError } from "../config/env.js";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";

const loopbackDatabaseHosts = new Set(["127.0.0.1", "localhost", "::1"]);

export function buildDatabaseOptions(config: DatabaseConfig) {
  if (!config.tlsEnabled && !loopbackDatabaseHosts.has(config.host.toLowerCase())) {
    throw new ConfigurationError("Remote database connections require sslaccept=strict.");
  }
  let ssl: { ca?: Buffer; rejectUnauthorized: true } | undefined;
  if (config.tlsEnabled) {
    try {
      ssl = {
        ...(config.caPath ? { ca: readFileSync(config.caPath) } : {}),
        rejectUnauthorized: true,
      };
    } catch {
      throw new ConfigurationError("The DATABASE_URL CA certificate could not be read.");
    }
  }
  return {
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionLimit: config.connectionLimit,
    // Keep a fixed pool so idle connections are reused instead of being
    // released and recreated against Hostinger's hourly connection quota.
    minimumIdle: config.connectionLimit,
    idleTimeout: 0,
    connectTimeout: 1500,
    acquireTimeout: 2500,
    socketTimeout: 2500,
    timezone: "+00:00",
    ssl,
  };
}

export function createDatabase(config: DatabaseConfig) {
  const adapter = new PrismaMariaDb(buildDatabaseOptions(config));
  return new PrismaClient({ adapter });
}

export type DatabaseReadiness = "ready" | "schema" | "offline";

export function checkDatabaseReadiness(database: PrismaClient | undefined) {
  return async (): Promise<DatabaseReadiness> => {
    if (!database) return "offline";
    try {
      const baseline = await database.schemaBaseline.findUnique({ where: { id: 10 } });
      return baseline ? "ready" : "schema";
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021") return "schema";
      return "offline";
    }
  };
}

export function checkSchemaBaseline(database: PrismaClient | undefined) {
  const check = checkDatabaseReadiness(database);
  return async () => await check() === "ready";
}
