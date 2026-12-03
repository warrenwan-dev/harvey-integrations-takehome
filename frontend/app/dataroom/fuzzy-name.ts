/**
 * Best subsequence match of a file name. Query characters must appear in
 * order. Consecutive letters, the start of the name, and word boundaries
 * score higher than the same letters spread through the name.
 */
export function fuzzyNameScore(query: string, name: string): number | null {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return 0;
  }

  const folded = name.toLowerCase();
  const memo = new Map<string, number>();

  function best(needleIndex: number, from: number): number {
    if (needleIndex === needle.length) {
      return 0;
    }
    const key = `${needleIndex}:${from}`;
    const cached = memo.get(key);
    if (cached !== undefined) {
      return cached;
    }

    let bestScore = -1;
    for (let index = from; index < folded.length; index += 1) {
      if (folded[index] !== needle[needleIndex]) {
        continue;
      }
      const rest = best(needleIndex + 1, index + 1);
      if (rest < 0) {
        continue;
      }
      let points = 8;
      if (index === 0) {
        points += 12;
      } else if (isNameBoundary(name, index)) {
        points += 10;
      }
      if (needleIndex > 0 && index === from) {
        points += 10;
      } else if (index > from) {
        points -= Math.min(index - from, 8);
      }
      bestScore = Math.max(bestScore, points + rest);
    }

    memo.set(key, bestScore);
    return bestScore;
  }

  const score = best(0, 0);
  return score < 0 ? null : score;
}

function isNameBoundary(name: string, index: number): boolean {
  const previous = name[index - 1];
  if (
    previous === " " ||
    previous === "." ||
    previous === "-" ||
    previous === "_" ||
    previous === "/"
  ) {
    return true;
  }
  const current = name[index];
  const previousIsLower =
    previous === previous.toLowerCase() && previous !== previous.toUpperCase();
  const currentIsUpper =
    current === current.toUpperCase() && current !== current.toLowerCase();
  return previousIsLower && currentIsUpper;
}

export function rankByFuzzyName<T extends { name: string }>(
  items: readonly T[],
  query: string,
): T[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return [...items];
  }

  const ranked: { item: T; index: number; score: number }[] = [];
  items.forEach((item, index) => {
    const score = fuzzyNameScore(trimmed, item.name);
    if (score != null) {
      ranked.push({ item, index, score });
    }
  });
  ranked.sort((left, right) => right.score - left.score || left.index - right.index);
  return ranked.map((entry) => entry.item);
}
