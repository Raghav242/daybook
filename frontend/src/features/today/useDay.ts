import { useCallback } from 'react';
import { api } from '../../shared/api/client';
import { useResource } from '../../shared/hooks/useResource';

/**
 * The selected day's records. A response is shown only for the date it was requested for:
 * switching days aborts the previous request, and an earlier day's data is never displayed
 * while the next one loads. Refreshes of the same day keep its rows on screen.
 */
export function useDay(date: string, revision: number) {
  const load = useCallback((signal: AbortSignal) => api.day(date, signal), [date]);
  const { data, error, loading } = useResource(load, revision);
  const day = data?.date === date ? data : undefined;
  return { day, error, loading: loading && !day };
}
