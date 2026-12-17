import { strict as assert } from "node:assert";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { clearSessionCache } from "../src/services/session-cache";

test("clears tenant and platform query state when the session ends", async () => {
  const client = new QueryClient();
  client.setQueryData(["tenant", "sensitive"], { address: "private" });
  client.setQueryData(["platform", "sensitive"], { email: "private@example.test" });
  await clearSessionCache(client);
  assert.equal(client.getQueryCache().getAll().length, 0);
});
