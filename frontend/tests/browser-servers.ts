import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const browserOrigins = {
  api: "http://127.0.0.1:4400",
  unavailableApi: "http://127.0.0.1:4401",
  development: "http://127.0.0.1:4411",
  built: "http://127.0.0.1:4412",
  unavailableFrontend: "http://127.0.0.1:4413",
};

const frontend = fileURLToPath(new URL("../", import.meta.url));
const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const vite = "node_modules/vite/bin/vite.js";
const integrationOptions = ["--mode", "integration", "--outDir", ".integration-dist"];
const portOf = (origin: string) => new URL(origin).port;

async function checkPort(origin: string) {
  const probe = createServer();
  probe.listen(Number(portOf(origin)), "127.0.0.1");
  await once(probe, "listening");
  await new Promise<void>((resolve) => probe.close(() => resolve()));
}

function apiEnvironment(origin: string, frontendOrigins: string, databaseUrl: string) {
  return {
    NODE_ENV: "test",
    APP_ENV: "test",
    HOST: "127.0.0.1",
    PORT: portOf(origin),
    DATABASE_URL: databaseUrl,
    ALLOWED_ORIGINS: frontendOrigins,
    LOG_LEVEL: "warn",
    AUTH_SECRET: randomBytes(32).toString("hex"),
    AUTH_FRONTEND_ORIGIN: frontendOrigins.split(",")[0],
    AUTH_TRUSTED_PROXIES: "",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    GOOGLE_REDIRECT_URI: "",
    RESEND_API_KEY: "",
    AUTH_MAIL_FROM: "",
    CASHFREE_MODE: "",
    CASHFREE_CLIENT_ID: "",
    CASHFREE_CLIENT_SECRET: "",
    CASHFREE_WEBHOOK_SECRET: "",
    CASHFREE_PREVIOUS_WEBHOOK_SECRET: "",
    CASHFREE_LIVE_ENABLED: "false",
  };
}

async function waitUntilListening(child: ChildProcess, url: string) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode) break;
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) }).catch(() => undefined);
    if (response) {
      await response.body?.cancel();
      if (response.ok) return;
    }
    await delay(150);
  }
  throw new Error(`Test server did not become ready at ${url}.`);
}

export default async function startBrowserServers() {
  const { api, unavailableApi, development, built, unavailableFrontend } = browserOrigins;
  await Promise.all(Object.values(browserOrigins).map(checkPort));
  const buildEnv = { ...process.env, VITE_API_BASE_URL: api };
  await promisify(execFile)(process.execPath, [vite, "build", ...integrationOptions], {
    cwd: frontend, env: buildEnv, timeout: 120_000, windowsHide: true,
  });
  await promisify(execFile)(process.execPath, [
    "node_modules/tsx/dist/cli.mjs", "scripts/prerender.tsx", ".integration-dist",
  ], { cwd: frontend, env: buildEnv, timeout: 30_000, windowsHide: true });

  const servers: ChildProcess[] = [];
  async function launch(cwd: string, args: string[], env: NodeJS.ProcessEnv, url: string) {
    // Direct child processes avoid shell process trees during Windows test cleanup.
    const child = spawn(process.execPath, args, {
      cwd, env: { ...process.env, ...env }, stdio: "inherit", windowsHide: true,
    });
    servers.push(child);
    await once(child, "spawn");
    await waitUntilListening(child, url);
  }
  async function stop() {
    await Promise.all(servers.map(async (child) => {
      if (!child.pid || child.exitCode !== null || child.signalCode) return;
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }));
  }
  function proxyEnvironment(origin: string, target: string) {
    return { DEV_PORT: portOf(origin), DEV_API_TARGET: target, VITE_API_BASE_URL: "" };
  }

  try {
    const apiEntry = process.env.BILLING_BROWSER_FIXTURE === "1" ?
      ["--import", "tsx", "tests/billing-browser-server.ts"] : ["dist/server.js"];
    await Promise.all([
      launch(backend, apiEntry, apiEnvironment(api, `${development},${built}`,
        process.env.TEST_DATABASE_URL || ""), `${api}/api/v1/health/live`),
      launch(backend, ["dist/server.js"], apiEnvironment(unavailableApi, unavailableFrontend,
        "mysql://fixture:placeholder@127.0.0.1:1/shipping_unavailable"), `${unavailableApi}/api/v1/health/live`),
      launch(frontend, [vite], proxyEnvironment(development, api), development),
      launch(frontend, [vite], proxyEnvironment(unavailableFrontend, unavailableApi), unavailableFrontend),
      launch(frontend, [vite, "preview", ...integrationOptions, "--host", "127.0.0.1", "--port", portOf(built),
        "--strictPort"], buildEnv, built),
    ]);
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
