// Finalist selection logic. Pure functions, fully unit-tested.

export interface Tally {
  artistId: string;
  votes: number;
}

export interface Ranked extends Tally {
  rank: number; // competition ranking: 1, 2, 2, 4 …
}

export function rankTallies(tallies: Tally[]): Ranked[] {
  const sorted = [...tallies].sort((a, b) => b.votes - a.votes || a.artistId.localeCompare(b.artistId));
  const out: Ranked[] = [];
  sorted.forEach((t, i) => {
    const rank = i > 0 && sorted[i - 1].votes === t.votes ? out[i - 1].rank : i + 1;
    out.push({ ...t, rank });
  });
  return out;
}

export interface PublicFinalistResult {
  clear: string[];     // definitely selected by public vote
  tied: string[];      // tied at the cut-off; the judging panel must choose
  tiedSlots: number;   // how many of `tied` the panel must choose
}

/**
 * The top `slots` artists by verified public votes. When a tie straddles the cut-off,
 * the tied artists are returned for the judging panel to resolve (config.tie_break = 'judges').
 */
export function determinePublicFinalists(ranked: Ranked[], slots: number): PublicFinalistResult {
  if (slots <= 0 || !ranked.length) return { clear: [], tied: [], tiedSlots: 0 };
  if (ranked.length <= slots) return { clear: ranked.map((r) => r.artistId), tied: [], tiedSlots: 0 };
  const cutoff = ranked[slots - 1].votes;
  const above = ranked.filter((r) => r.votes > cutoff);
  const at = ranked.filter((r) => r.votes === cutoff);
  if (above.length + at.length <= slots) {
    return { clear: [...above, ...at].map((r) => r.artistId), tied: [], tiedSlots: 0 };
  }
  return { clear: above.map((r) => r.artistId), tied: at.map((r) => r.artistId), tiedSlots: slots - above.length };
}

export interface JudgePick {
  judge: string;
  artistId: string;
  rank: number; // 1 = first choice
}

export interface JudgeAggregate {
  artistId: string;
  points: number;
  judges: number;
  firstChoices: number;
}

/** Borda count: with N slots, a judge's 1st choice earns N points, 2nd N-1 … */
export function aggregateJudgePicks(picks: JudgePick[], slots: number): JudgeAggregate[] {
  const map = new Map<string, JudgeAggregate>();
  for (const p of picks) {
    if (p.rank < 1 || p.rank > slots) continue;
    const a = map.get(p.artistId) || { artistId: p.artistId, points: 0, judges: 0, firstChoices: 0 };
    a.points += slots - p.rank + 1;
    a.judges += 1;
    if (p.rank === 1) a.firstChoices += 1;
    map.set(p.artistId, a);
  }
  return [...map.values()].sort(
    (a, b) => b.points - a.points || b.firstChoices - a.firstChoices || b.judges - a.judges || a.artistId.localeCompare(b.artistId),
  );
}

export interface SelectionInput {
  publicIds: string[];   // final public-vote finalists (clear + tie-break winners)
  judgeIds: string[];    // judge-selected finalists
  publicSlots: number;
  judgeSlots: number;
  eligibleIds: Set<string>;
}

/** Validates a complete finalist slate. Returns human-readable problems (empty = valid). */
export function validateSelection(s: SelectionInput): string[] {
  const errors: string[] = [];
  if (s.publicIds.length !== s.publicSlots) errors.push(`Exactly ${s.publicSlots} public-vote finalists are required (have ${s.publicIds.length}).`);
  if (s.judgeIds.length !== s.judgeSlots) errors.push(`Exactly ${s.judgeSlots} judge-selected finalists are required (have ${s.judgeIds.length}).`);
  const all = [...s.publicIds, ...s.judgeIds];
  const seen = new Set<string>();
  for (const id of all) {
    if (seen.has(id)) errors.push('The same artist cannot be selected as a finalist twice.');
    seen.add(id);
    if (!s.eligibleIds.has(id)) errors.push('Only approved artists who took part in voting can be finalists.');
  }
  return [...new Set(errors)];
}
