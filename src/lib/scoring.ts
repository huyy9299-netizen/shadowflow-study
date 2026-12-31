export type WordMatchStatus = 'correct' | 'close' | 'missed';

export interface ScoredWord {
  display: string;
  normalized: string;
  status: WordMatchStatus;
  spokenAs?: string;
}

export interface ShadowingScore {
  score: number;
  correctCount: number;
  closeCount: number;
  missedCount: number;
  totalCount: number;
  words: ScoredWord[];
}

const CONTRACTION_MAP: Record<string, string[]> = {
  "i'm": ['i', 'am'],
  "i've": ['i', 'have'],
  "i'll": ['i', 'will'],
  "i'd": ['i', 'would'],
  "you're": ['you', 'are'],
  "you've": ['you', 'have'],
  "you'll": ['you', 'will'],
  "you'd": ['you', 'would'],
  "he's": ['he', 'is'],
  "she's": ['she', 'is'],
  "it's": ['it', 'is'],
  "we're": ['we', 'are'],
  "we've": ['we', 'have'],
  "we'll": ['we', 'will'],
  "they're": ['they', 'are'],
  "they've": ['they', 'have'],
  "they'll": ['they', 'will'],
  "that's": ['that', 'is'],
  "there's": ['there', 'is'],
  "what's": ['what', 'is'],
  "let's": ['let', 'us'],
  "don't": ['do', 'not'],
  "doesn't": ['does', 'not'],
  "didn't": ['did', 'not'],
  "can't": ['can', 'not'],
  cannot: ['can', 'not'],
  "won't": ['will', 'not'],
  "wouldn't": ['would', 'not'],
  "couldn't": ['could', 'not'],
  "shouldn't": ['should', 'not'],
  "isn't": ['is', 'not'],
  "aren't": ['are', 'not'],
  "wasn't": ['was', 'not'],
  "weren't": ['were', 'not'],
  "haven't": ['have', 'not'],
  "hasn't": ['has', 'not'],
  gonna: ['going', 'to'],
  wanna: ['want', 'to'],
  gotta: ['got', 'to'],
  ok: ['okay'],
};

function cleanToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '');
}

function expandForComparison(tokens: string[]): string[] {
  const out: string[] = [];
  for (const raw of tokens) {
    const cleaned = cleanToken(raw);
    if (!cleaned) continue;
    const expanded = CONTRACTION_MAP[cleaned];
    if (expanded) {
      out.push(...expanded);
    } else {
      out.push(cleaned.replace(/'/g, ''));
    }
  }
  return out;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function isCloseMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4) return false;
  return levenshtein(a, b) <= 1;
}

/**
 * Align target sentence words against TinyASR spoken output using LCS + gap Levenshtein check.
 * Every target display word receives an explicit 'correct' | 'close' | 'missed' status.
 */
export function compareShadowing(targetText: string, spokenText: string): ShadowingScore {
  const displayTokens = targetText.trim().split(/\s+/).filter(Boolean);
  if (displayTokens.length === 0) {
    return { score: 0, correctCount: 0, closeCount: 0, missedCount: 0, totalCount: 0, words: [] };
  }

  // Map each expanded target unit back to its original display word index.
  const targetUnits: { norm: string; displayIdx: number }[] = [];
  displayTokens.forEach((raw, idx) => {
    const expanded = expandForComparison([raw]);
    if (expanded.length === 0) {
      targetUnits.push({ norm: '', displayIdx: idx });
    } else {
      for (const norm of expanded) {
        targetUnits.push({ norm, displayIdx: idx });
      }
    }
  });

  const spokenUnits = expandForComparison(spokenText.trim().split(/\s+/).filter(Boolean));
  const m = targetUnits.length;
  const n = spokenUnits.length;

  // Compute LCS table between targetUnits and spokenUnits.
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (targetUnits[i].norm && targetUnits[i].norm === spokenUnits[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  // Backtrack exact LCS pairs.
  const unitStatus: WordMatchStatus[] = new Array<WordMatchStatus>(m).fill('missed');
  const unitSpokenAs: (string | undefined)[] = new Array(m).fill(undefined);
  const anchors: [number, number][] = [[-1, -1]];

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (targetUnits[i].norm && targetUnits[i].norm === spokenUnits[j]) {
      unitStatus[i] = 'correct';
      anchors.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  anchors.push([m, n]);

  // Inside each unmatched gap between anchors, check for close matches (Levenshtein <= 1).
  for (let a = 0; a < anchors.length - 1; a++) {
    const [tiStart, siStart] = anchors[a];
    const [tiEnd, siEnd] = anchors[a + 1];
    const usedSpoken = new Set<number>();

    for (let ti = tiStart + 1; ti < tiEnd; ti++) {
      const targetNorm = targetUnits[ti].norm;
      if (!targetNorm) continue;
      for (let si = siStart + 1; si < siEnd; si++) {
        if (usedSpoken.has(si)) continue;
        if (isCloseMatch(targetNorm, spokenUnits[si])) {
          unitStatus[ti] = 'close';
          unitSpokenAs[ti] = spokenUnits[si];
          usedSpoken.add(si);
          break;
        }
      }
    }
  }

  // Roll unit statuses back up to original display words.
  const words: ScoredWord[] = displayTokens.map((display, idx) => {
    const related = targetUnits
      .map((u, unitIdx) => ({ u, unitIdx }))
      .filter((item) => item.u.displayIdx === idx);

    const statuses = related.map((r) => unitStatus[r.unitIdx]);
    let status: WordMatchStatus = 'missed';
    if (statuses.length > 0 && statuses.every((s) => s === 'correct')) {
      status = 'correct';
    } else if (statuses.some((s) => s === 'correct' || s === 'close')) {
      status = 'close';
    }

    const spokenAs = related
      .map((r) => unitSpokenAs[r.unitIdx])
      .filter(Boolean)
      .join(' ');

    return {
      display,
      normalized: cleanToken(display),
      status,
      ...(spokenAs ? { spokenAs } : {}),
    };
  });

  const correctCount = words.filter((w) => w.status === 'correct').length;
  const closeCount = words.filter((w) => w.status === 'close').length;
  const missedCount = words.length - correctCount - closeCount;
  const score = Math.round(((correctCount + closeCount * 0.6) / words.length) * 100);

  return {
    score,
    correctCount,
    closeCount,
    missedCount,
    totalCount: words.length,
    words,
  };
}
