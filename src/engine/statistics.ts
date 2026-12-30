// Marginal interval for one card, not a test between competing moves.
export function wilson(hits: number, n: number): [number, number] {
  const z = 1.96, p = hits / n, denom = 1 + z * z / n;
  const center = (p + z * z / (2 * n)) / denom;
  const half = z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

// Under the null of no advantage, among discordant pairs the candidate
// wins with probability <= 1/2. Hoeffding + union bound over directions,
// every pair and all *prespecified* looks, including the terminal one.
export function reliablyAhead(wins: number, losses: number, cards: number, looks: number) {
  return wins > losses && (wins - losses) ** 2 >
    2 * (wins + losses) * Math.log(cards * (cards - 1) * looks / 0.05);
}

export function checkpoints(amount: number, adaptive: boolean) {
  const sizes: number[] = [];
  if (adaptive) for (let n = 128; n < amount; n *= 2) sizes.push(n);
  return [...sizes, amount];
}
