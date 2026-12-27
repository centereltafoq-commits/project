import { MAX_PAGE_SIZE, PaginatedResult } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';

const DEFAULT_MAX_PAGES = 50;
const PARALLEL_BATCH_SIZE = 5;

/**
 * Fetches all pages from a paginated API endpoint without truncating at the 100-item page cap.
 * Uses controlled parallel batching for subsequent pages to avoid N+1 waterfall latency.
 */
export async function fetchAllPaginated<T>(
  endpoint: string,
  params: Record<string, unknown> = {},
  maxPages = DEFAULT_MAX_PAGES,
): Promise<T[]> {
  const firstRes = await apiClient.get<PaginatedResult<T>>(endpoint, {
    params: { ...params, page: 1, limit: MAX_PAGE_SIZE },
  });

  const firstItems = firstRes.data?.data ?? [];
  const totalPages = Math.min(maxPages, Math.max(1, Number(firstRes.data?.meta?.totalPages ?? 1)));

  if (totalPages <= 1) {
    return firstItems;
  }

  const allItems: T[] = [...firstItems];
  for (let startPage = 2; startPage <= totalPages; startPage += PARALLEL_BATCH_SIZE) {
    const endPage = Math.min(totalPages, startPage + PARALLEL_BATCH_SIZE - 1);
    const batchPromises: Array<Promise<T[]>> = [];

    for (let page = startPage; page <= endPage; page += 1) {
      batchPromises.push(
        apiClient
          .get<PaginatedResult<T>>(endpoint, {
            params: { ...params, page, limit: MAX_PAGE_SIZE },
          })
          .then((res) => res.data?.data ?? []),
      );
    }

    const batchResults = await Promise.all(batchPromises);
    for (const chunk of batchResults) {
      allItems.push(...chunk);
    }
  }

  return allItems;
}
