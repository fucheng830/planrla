import { useEffect, useState } from 'react';

import { authenticatedFetch } from '../../../utils/api';
import { countPendingNeedsYou, type NeedsYouSummaryMap } from '../utils/needsYouCount';

/** Polls the existing worker summary source; null means the initial count is not known yet. */
export function useNeedsYouCount(sessionIds: string[]): number | null {
  const idsKey = sessionIds.join(',');
  const [summaries, setSummaries] = useState<NeedsYouSummaryMap>({});

  useEffect(() => {
    if (!idsKey) return;

    let active = true;
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await authenticatedFetch(
          `/api/providers/sessions/worker-summaries?ids=${encodeURIComponent(idsKey)}`,
        );
        if (!response.ok) return;
        const body = (await response.json()) as { data?: { summaries?: NeedsYouSummaryMap } };
        const nextSummaries = body.data?.summaries;
        if (active && nextSummaries) {
          setSummaries((previous) => ({ ...previous, ...nextSummaries }));
        }
      } catch {
        // Keep the last confirmed count; the next poll retries without a false glow reset.
      } finally {
        inFlight = false;
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [idsKey]);

  if (!idsKey) return 0;
  return countPendingNeedsYou(summaries, sessionIds);
}
