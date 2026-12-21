export interface ByIdSubscriptionCandidate {
  user: string;
  id: number;
  dueAt: number;
}

/** Select active by-id subscriptions that are due, in due-time order. */
export function selectDueByIdSubscriptions(
  candidates: ByIdSubscriptionCandidate[],
  nowSeconds: number,
  gracePeriod = 0,
): ByIdSubscriptionCandidate[] {
  return candidates
    .filter(
      (candidate) =>
        candidate.id > 0 &&
        candidate.dueAt <= nowSeconds &&
        (gracePeriod <= 0 || nowSeconds <= candidate.dueAt + gracePeriod),
    )
    .sort(
      (a, b) =>
        a.dueAt - b.dueAt ||
        a.user.localeCompare(b.user) ||
        a.id - b.id,
    );
}
