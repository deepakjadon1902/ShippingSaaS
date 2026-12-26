import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { tenantApi, type TenantContext } from "@/services/tenant-api";
import { activeQuery, businessQuery, detailQuery } from "./shared";

const workspaceStaleTime = 30_000;
const workspaceCacheTime = 5 * 60_000;

export function useBusinessList(enabled = true) {
  return useInfiniteQuery({
    queryKey: [...businessQuery, "list"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => tenantApi.list(signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: workspaceStaleTime, gcTime: workspaceCacheTime, refetchOnWindowFocus: false, enabled,
  });
}

export function useActiveBusiness(enabled = true) {
  return useQuery({
    queryKey: activeQuery, queryFn: ({ signal }) => tenantApi.active(signal),
    staleTime: workspaceStaleTime, gcTime: workspaceCacheTime, refetchOnWindowFocus: false, enabled,
  });
}

export function useSwitchBusiness(onSelected?: (context: TenantContext) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: tenantApi.select,
    onSuccess: async (context) => {
      await client.cancelQueries({ queryKey: businessQuery });
      client.removeQueries({ queryKey: [...businessQuery, "detail"] });
      client.setQueryData(activeQuery, context);
      client.setQueryData(detailQuery(context.tenant.id), context);
      onSelected?.(context);
    },
    onError: () => { void client.invalidateQueries({ queryKey: businessQuery }); },
  });
}
