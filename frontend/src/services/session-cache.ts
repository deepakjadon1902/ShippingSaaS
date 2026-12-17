import type { QueryClient } from "@tanstack/react-query";

/** Remove all server state before an authenticated browser session ends. */
export async function clearSessionCache(client: QueryClient) {
  await client.cancelQueries();
  client.clear();
}
