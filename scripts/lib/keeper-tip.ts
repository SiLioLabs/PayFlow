/** Estimate the keeper share using the contract's truncating bps math. */
export function calculateKeeperTip(
  amountStroops: bigint,
  effectiveFeeBps: number,
  keeperTipBps: number,
  hasFeeRecipient: boolean,
): bigint {
  if (
    !hasFeeRecipient ||
    amountStroops <= 0n ||
    effectiveFeeBps <= 0 ||
    keeperTipBps <= 0
  ) {
    return 0n;
  }
  const fee = (amountStroops * BigInt(effectiveFeeBps)) / 10_000n;
  return (fee * BigInt(keeperTipBps)) / 10_000n;
}
