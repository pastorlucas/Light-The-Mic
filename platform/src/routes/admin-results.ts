// Admin: vote statistics and suspicious-vote review, results lock, judging, finalist selection & publishing.
import { isSuperAdmin } from '../lib/auth.ts';
import { auditStmt, getArtist, type EventRec } from '../lib/db.ts';
import { aggregateJudgePicks, determinePublicFinalists, rankTallies, validateSelection, type Ranked } from '../lib/finalists.ts';
import { html, raw } from '../lib/html.ts';
import { ipHash, redirect } from '../lib/http.ts';
import { notifyArtist } from '../lib/notify.ts';
import { formatLocal, iso, phaseAt } from '../lib/time.ts';
import { blockVoterStmt } from './vote.ts';
import { adminPage, back, flashFrom, formAll, localTime, type AdminCtx } from './admin-shared.ts';

const FLAG_LABELS: Record<string, string> = {
  datacenter_network: 'Hosting/VPN network',
  network_burst: 'Many votes from one network',
  shared_device: 'Many voters on one device',
  disposable_email: 'Disposable email',
  no_device_cookie: 'No device cookie',
};

// ---------- Votes ----------

export async function votesAdmin(a: AdminCtx, e: EventRec): Promise<Response> {
  const db = a.env.DB;
  const path = `/admin/e/${e.id}/votes`;
  if (a.req.method === 'POST') {
    if (e.results_locked_at) return redirect(back(path, undefined, 'Results are locked; votes can no longer be changed.'));
    const f = await formAll(a.req);
    const op = String(f.get('op') || '');
    const decision = f.get('decision') === 'count' ? 'counted' : 'invalidated';
    const t = iso(a.now);
    const actor = a.admin.email;
    if (op === 'selected') {
      const ids = f.getAll('vote_id').map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
      if (!ids.length) return redirect(back(path, undefined, 'No votes selected.'));
      const ph = ids.map(() => '?').join(',');
      await db.batch([
        db.prepare(`UPDATE votes SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE event_id = ? AND status = 'pending_review' AND id IN (${ph})`).bind(decision, actor, t, e.id, ...ids),
        auditStmt(db, { eventId: e.id, actor, action: `votes.${decision}`, entity: 'votes', detail: { ids } }, a.now),
      ]);
      return redirect(back(path, `${ids.length} vote(s) marked ${decision}.`));
    }
    if (op === 'reason') {
      const reason = String(f.get('reason') || '');
      if (!FLAG_LABELS[reason]) return redirect(back(path, undefined, 'Unknown reason.'));
      const res = await db
        .prepare(`UPDATE votes SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE event_id = ? AND status = 'pending_review' AND id IN (SELECT vote_id FROM vote_flags WHERE event_id = ? AND reason = ?)`)
        .bind(decision, actor, t, e.id, e.id, reason)
        .run();
      await auditStmt(db, { eventId: e.id, actor, action: `votes.${decision}_by_reason`, entity: 'votes', detail: { reason, changed: res.meta.changes } }, a.now).run();
      return redirect(back(path, `${res.meta.changes || 0} vote(s) flagged "${FLAG_LABELS[reason]}" marked ${decision}.`));
    }
    if (op === 'block') {
      const voterId = String(f.get('voter_id') || '');
      await db.batch(await blockVoterStmt(a.env, voterId, String(f.get('note') || 'Suspicious voting'), actor, e.id, a.now));
      return redirect(back(path, 'Voter blocked; all their votes invalidated.'));
    }
    return redirect(back(path, undefined, 'Unknown action.'));
  }

  const totals = await db
    .prepare(
      `SELECT a.id, a.reg_number, p.stage_name,
        COALESCE(SUM(v.status = 'counted'), 0) AS counted, COALESCE(SUM(v.status = 'pending_review'), 0) AS pending, COALESCE(SUM(v.status = 'invalidated'), 0) AS invalidated
       FROM artists a JOIN artist_profiles p ON p.artist_id = a.id LEFT JOIN votes v ON v.artist_id = a.id AND v.event_id = a.event_id
       WHERE a.event_id = ? AND (a.status = 'approved' OR v.id IS NOT NULL) GROUP BY a.id ORDER BY counted DESC, p.stage_name`,
    )
    .bind(e.id)
    .all<{ id: string; reg_number: string; stage_name: string; counted: number; pending: number; invalidated: number }>();
  const days = await db
    .prepare("SELECT vote_day, COUNT(*) AS n, SUM(status = 'counted') AS counted, COUNT(DISTINCT voter_id) AS voters FROM votes WHERE event_id = ? GROUP BY vote_day ORDER BY vote_day")
    .bind(e.id)
    .all<{ vote_day: string; n: number; counted: number; voters: number }>();
  const voters = await db.prepare("SELECT method, COUNT(*) AS n, SUM(blocked) AS blocked FROM voters WHERE event_id = ? GROUP BY method").bind(e.id).all<{ method: string; n: number; blocked: number }>();
  const reasons = await db
    .prepare("SELECT f.reason, COUNT(*) AS n FROM vote_flags f JOIN votes v ON v.id = f.vote_id WHERE f.event_id = ? AND v.status = 'pending_review' GROUP BY f.reason ORDER BY n DESC")
    .bind(e.id)
    .all<{ reason: string; n: number }>();
  const pending = await db
    .prepare(
      `SELECT v.id, v.vote_day, v.created_at, v.ip_hash, v.device_hash, v.asn, v.country, v.voter_id, vt.method, vt.email_domain, p.stage_name,
        (SELECT group_concat(reason, ',') FROM vote_flags f WHERE f.vote_id = v.id) AS reasons
       FROM votes v JOIN artist_profiles p ON p.artist_id = v.artist_id JOIN voters vt ON vt.id = v.voter_id
       WHERE v.event_id = ? AND v.status = 'pending_review' ORDER BY v.id DESC LIMIT 200`,
    )
    .bind(e.id)
    .all<Record<string, string | number | null>>();
  const pendingTotal = totals.results.reduce((s, r) => s + Number(r.pending), 0);

  const body = html`<h1>Votes</h1>
<p>${phaseAt(e.status, e.config, a.now) === 'voting' ? 'Voting is open' : 'Voting is not open'} · ${formatLocal(e.config.voting_opens, e.utc_offset_minutes, e.config.timezone_label)} – ${formatLocal(e.config.voting_closes, e.utc_offset_minutes, e.config.timezone_label)}</p>
<div class="kpis">
  <div><b>${totals.results.reduce((s, r) => s + Number(r.counted), 0)}</b><span>Counted</span></div>
  <div><b>${pendingTotal}</b><span>Held for review</span></div>
  <div><b>${totals.results.reduce((s, r) => s + Number(r.invalidated), 0)}</b><span>Invalidated</span></div>
  <div><b>${voters.results.reduce((s, r) => s + Number(r.n), 0)}</b><span>Verified voters</span></div>
</div>
<p class="hint">Voters: ${voters.results.map((v) => `${v.method} ${v.n}${v.blocked ? ` (${v.blocked} blocked)` : ''}`).join(' · ') || 'none yet'}</p>
<h2>By artist</h2>
<table class="table"><thead><tr><th>Artist</th><th>Counted</th><th>Held</th><th>Invalid</th></tr></thead><tbody>
${totals.results.map((r) => html`<tr><td>${r.stage_name} <small class="muted">${r.reg_number}</small></td><td><b>${r.counted}</b></td><td>${r.pending}</td><td>${r.invalidated}</td></tr>`)}
</tbody></table>
<h2>By day</h2>
<table class="table small"><thead><tr><th>Day</th><th>Votes</th><th>Counted</th><th>Voters</th></tr></thead><tbody>
${days.results.map((d) => html`<tr><td>${d.vote_day}</td><td>${d.n}</td><td>${d.counted}</td><td>${d.voters}</td></tr>`)}
</tbody></table>
<h2>Suspicious-vote review</h2>
<p class="hint">Votes from hosting/VPN networks, unusual bursts from one network, shared devices or disposable emails are held here and are <b>not counted</b> until reviewed. All held votes must be resolved before results can be locked.</p>
${reasons.results.length
    ? html`<div class="reason-list">${reasons.results.map(
        (r) => html`<form method="post" class="inline-form reason-row"><input type="hidden" name="op" value="reason"><input type="hidden" name="reason" value="${r.reason}">
  <span><b>${FLAG_LABELS[r.reason] || r.reason}</b>: ${r.n} held</span>
  <button class="btn btn-outline small" name="decision" value="count" data-confirm="Count all ${r.n} held votes with this flag?">Count all</button>
  <button class="btn btn-danger small" name="decision" value="invalidate" data-confirm="Invalidate all ${r.n} held votes with this flag?">Invalidate all</button></form>`,
      )}</div>`
    : html`<p class="ok">No votes are waiting for review.</p>`}
${pending.results.length
    ? html`<form method="post"><input type="hidden" name="op" value="selected">
<table class="table small"><thead><tr><th></th><th>When</th><th>For</th><th>Voter</th><th>Network / device</th><th>Flags</th><th></th></tr></thead><tbody>
${pending.results.map(
  (v) => html`<tr><td><input type="checkbox" name="vote_id" value="${v.id}" aria-label="Select vote"></td><td>${localTime(e, String(v.created_at))}</td><td>${v.stage_name}</td>
  <td>${v.method}${v.email_domain ? ` @${v.email_domain}` : ''}</td><td>net ${String(v.ip_hash || '').slice(0, 6)} · AS${v.asn ?? '?'} ${v.country || ''} · dev ${String(v.device_hash || '—').slice(0, 6)}</td>
  <td>${String(v.reasons || '').split(',').map((x) => FLAG_LABELS[x] || x).join(', ')}</td>
  <td><button class="btn btn-link small" type="submit" form="block-${v.id}">Block voter</button></td></tr>`,
)}
</tbody></table>
<div class="inline-form"><button class="btn btn-outline" name="decision" value="count">Count selected</button><button class="btn btn-danger" name="decision" value="invalidate">Invalidate selected</button></div>
</form>
${pending.results.map((v) => html`<form method="post" id="block-${v.id}" data-confirm="Block this voter and invalidate all their votes?"><input type="hidden" name="op" value="block"><input type="hidden" name="voter_id" value="${v.voter_id}"></form>`)}`
    : ''}`;
  return adminPage(a, e, 'Votes', body, flashFrom(a));
}

// ---------- Shared results state ----------

interface ResultRow extends Ranked {
  stageName: string;
  regNumber: string;
  slug: string;
  category: string;
  videoUrl: string;
}

async function loadResults(a: AdminCtx, e: EventRec): Promise<ResultRow[]> {
  const r = await a.env.DB.prepare(
    `SELECT r.artist_id, r.counted_votes, r.rank, p.stage_name, a.reg_number, p.slug, p.category, p.video_url
     FROM results r JOIN artists a ON a.id = r.artist_id JOIN artist_profiles p ON p.artist_id = r.artist_id WHERE r.event_id = ? ORDER BY r.rank, p.stage_name`,
  )
    .bind(e.id)
    .all<{ artist_id: string; counted_votes: number; rank: number; stage_name: string; reg_number: string; slug: string; category: string; video_url: string }>();
  return r.results.map((x) => ({ artistId: x.artist_id, votes: x.counted_votes, rank: x.rank, stageName: x.stage_name, regNumber: x.reg_number, slug: x.slug, category: x.category, videoUrl: x.video_url }));
}

async function judgePicks(a: AdminCtx, e: EventRec, kind: 'finalist' | 'tiebreak') {
  const r = await a.env.DB.prepare('SELECT judge_email, artist_id, rank FROM judge_picks WHERE event_id = ? AND kind = ? ORDER BY judge_email, rank').bind(e.id, kind).all<{ judge_email: string; artist_id: string; rank: number }>();
  return r.results;
}

// ---------- Finalists (admin) ----------

export async function finalistsAdmin(a: AdminCtx, e: EventRec): Promise<Response> {
  const db = a.env.DB;
  const path = `/admin/e/${e.id}/results`;
  const c = e.config;
  const phase = phaseAt(e.status, c, a.now);
  const actor = a.admin.email;
  const t = iso(a.now);

  if (a.req.method === 'POST') {
    const f = await formAll(a.req);
    const op = String(f.get('op') || '');
    const ipH = await ipHash(a.env, a.req);

    if (op === 'lock') {
      if (e.results_locked_at) return redirect(back(path, undefined, 'Results are already locked.'));
      if (phase !== 'closed') return redirect(back(path, undefined, 'Results can only be locked after voting closes.'));
      const pending = await db.prepare("SELECT COUNT(*) AS n FROM votes WHERE event_id = ? AND status = 'pending_review'").bind(e.id).first<{ n: number }>();
      if (pending?.n) return redirect(back(path, undefined, `${pending.n} held vote(s) must be reviewed first (Votes page).`));
      const tallies = await db
        .prepare(
          `SELECT a.id AS artist_id, COUNT(v.id) AS votes FROM artists a JOIN artist_profiles p ON p.artist_id = a.id
           LEFT JOIN votes v ON v.artist_id = a.id AND v.event_id = a.event_id AND v.status = 'counted'
           WHERE a.event_id = ? AND a.status = 'approved' AND p.published = 1 GROUP BY a.id`,
        )
        .bind(e.id)
        .all<{ artist_id: string; votes: number }>();
      const ranked = rankTallies(tallies.results.map((x) => ({ artistId: x.artist_id, votes: Number(x.votes) })));
      await db.batch([
        db.prepare('DELETE FROM results WHERE event_id = ?').bind(e.id),
        ...ranked.map((r) => db.prepare('INSERT INTO results (event_id, artist_id, counted_votes, rank, locked_at) VALUES (?,?,?,?,?)').bind(e.id, r.artistId, r.votes, r.rank, t)),
        db.prepare('UPDATE events SET results_locked_at = ?, results_locked_by = ?, updated_at = ? WHERE id = ?').bind(t, actor, t, e.id),
        auditStmt(db, { eventId: e.id, actor, action: 'results.lock', entity: 'event', entityId: e.id, detail: { ranked }, ipHash: ipH }, a.now),
      ]);
      return redirect(back(path, 'Results locked. Judges can now submit their selections.'));
    }

    if (op === 'unlock') {
      if (!isSuperAdmin(a.admin)) return redirect(back(path, undefined, 'Only a super admin can unlock results.'));
      if (e.finalists_published_at) return redirect(back(path, undefined, 'Finalists are already published.'));
      await db.batch([
        db.prepare('DELETE FROM finalists WHERE event_id = ?').bind(e.id),
        db.prepare('DELETE FROM results WHERE event_id = ?').bind(e.id),
        db.prepare('UPDATE events SET results_locked_at = NULL, results_locked_by = NULL, updated_at = ? WHERE id = ?').bind(t, e.id),
        auditStmt(db, { eventId: e.id, actor, action: 'results.unlock', entity: 'event', entityId: e.id, ipHash: ipH }, a.now),
      ]);
      return redirect(back(path, 'Results unlocked.'));
    }

    if (!e.results_locked_at) return redirect(back(path, undefined, 'Lock the results first.'));
    if (e.finalists_published_at && op !== 'notify') return redirect(back(path, undefined, 'Finalists are already published.'));
    const results = await loadResults(a, e);
    const pub = determinePublicFinalists(results, c.public_finalists);

    if (op === 'propose') {
      const tieIds = f.getAll('tie_id').map(String);
      const judgeIds = f.getAll('judge_id').map(String);
      const note = String(f.get('note') || '').slice(0, 1000);
      const errors: string[] = [];
      if (tieIds.length !== pub.tiedSlots) errors.push(`The judging panel must choose exactly ${pub.tiedSlots} of the tied artists.`);
      if (tieIds.some((id) => !pub.tied.includes(id))) errors.push('Tie-break choices must come from the tied artists.');
      if (pub.tiedSlots && !note) errors.push('Please record how the judging panel resolved the tie.');
      const publicIds = [...pub.clear, ...tieIds];
      errors.push(
        ...validateSelection({ publicIds, judgeIds, publicSlots: Math.min(c.public_finalists, results.length), judgeSlots: c.judge_finalists, eligibleIds: new Set(results.map((r) => r.artistId)) }),
      );
      if (errors.length) return redirect(back(path, undefined, errors.join(' ')));
      let pos = 0;
      const rows = [
        ...pub.clear.map((id) => ({ id, source: 'public_vote' })),
        ...tieIds.map((id) => ({ id, source: 'public_tiebreak' })),
        ...judgeIds.map((id) => ({ id, source: 'judges' })),
      ];
      await db.batch([
        db.prepare('DELETE FROM finalists WHERE event_id = ?').bind(e.id),
        ...rows.map((r) =>
          db.prepare('INSERT INTO finalists (event_id, artist_id, source, position, note, proposed_by, proposed_at) VALUES (?,?,?,?,?,?,?)').bind(e.id, r.id, r.source, ++pos, r.source === 'public_tiebreak' ? note : null, actor, t),
        ),
        auditStmt(db, { eventId: e.id, actor, action: 'finalists.propose', entity: 'event', entityId: e.id, detail: { rows, note }, ipHash: ipH }, a.now),
      ]);
      return redirect(back(path, 'Finalists proposed. An administrator must now confirm them.'));
    }

    if (op === 'confirm') {
      const rows = await db.prepare('SELECT proposed_by, confirmed_at FROM finalists WHERE event_id = ?').bind(e.id).all<{ proposed_by: string; confirmed_at: string | null }>();
      if (rows.results.length !== Math.min(c.public_finalists, results.length) + c.judge_finalists) return redirect(back(path, undefined, 'No complete proposal to confirm.'));
      if (c.require_distinct_confirmer && rows.results.some((r) => r.proposed_by === actor)) return redirect(back(path, undefined, 'A different administrator must confirm the finalists.'));
      await db.batch([
        db.prepare('UPDATE finalists SET confirmed_by = ?, confirmed_at = ? WHERE event_id = ?').bind(actor, t, e.id),
        auditStmt(db, { eventId: e.id, actor, action: 'finalists.confirm', entity: 'event', entityId: e.id, ipHash: ipH }, a.now),
      ]);
      return redirect(back(path, 'Finalists confirmed. You can now publish them.'));
    }

    if (op === 'publish') {
      const unconfirmed = await db.prepare('SELECT COUNT(*) AS n, SUM(confirmed_at IS NULL) AS u FROM finalists WHERE event_id = ?').bind(e.id).first<{ n: number; u: number }>();
      if (!unconfirmed?.n || unconfirmed.u) return redirect(back(path, undefined, 'Finalists must be confirmed before publishing.'));
      await db.batch([
        db.prepare('UPDATE events SET finalists_published_at = ?, finalists_published_by = ?, updated_at = ? WHERE id = ?').bind(t, actor, t, e.id),
        auditStmt(db, { eventId: e.id, actor, action: 'finalists.publish', entity: 'event', entityId: e.id, ipHash: ipH }, a.now),
      ]);
      const ids = await db.prepare('SELECT artist_id FROM finalists WHERE event_id = ? ORDER BY position').bind(e.id).all<{ artist_id: string }>();
      const freshEvent = { ...e, finalists_published_at: t };
      a.ctx.waitUntil(
        (async () => {
          for (const x of ids.results) {
            const art = await getArtist(db, e.id, x.artist_id);
            if (art) await notifyArtist(a.env, freshEvent, art, 'finalist', a.now);
          }
        })().catch((err) => console.error(err)),
      );
      return redirect(back(path, 'Finalists published! Finalists with email were notified. Send the "Finalist announcement" Messenger message from each artist page.'));
    }

    if (op === 'reset') {
      await db.batch([
        db.prepare('DELETE FROM finalists WHERE event_id = ?').bind(e.id),
        auditStmt(db, { eventId: e.id, actor, action: 'finalists.reset', entity: 'event', entityId: e.id, ipHash: ipH }, a.now),
      ]);
      return redirect(back(path, 'Proposal cleared.'));
    }
    return redirect(back(path, undefined, 'Unknown action.'));
  }

  // ----- GET -----
  if (!e.results_locked_at) {
    const pending = await db.prepare("SELECT COUNT(*) AS n FROM votes WHERE event_id = ? AND status = 'pending_review'").bind(e.id).first<{ n: number }>();
    const standings = await db
      .prepare(
        `SELECT p.stage_name, COUNT(v.id) AS votes FROM artists a JOIN artist_profiles p ON p.artist_id = a.id
         LEFT JOIN votes v ON v.artist_id = a.id AND v.status = 'counted' WHERE a.event_id = ? AND a.status = 'approved' GROUP BY a.id ORDER BY votes DESC LIMIT 50`,
      )
      .bind(e.id)
      .all<{ stage_name: string; votes: number }>();
    return adminPage(
      a,
      e,
      'Finalists',
      html`<h1>Finalist selection</h1>
<ol class="steps-list">
  <li><b>Voting closes</b> ${formatLocal(c.voting_closes, e.utc_offset_minutes, c.timezone_label)} ${phase === 'closed' ? '✔' : ''}</li>
  <li><b>Review held votes</b>: ${pending?.n || 0} remaining ${pending?.n ? html`(<a href="/admin/e/${e.id}/votes">review</a>)` : '✔'}</li>
  <li><b>Lock results</b> (top ${c.public_finalists} by verified votes are public-vote finalists; ties go to the judging panel)</li>
  <li><b>Judges</b> each submit their ${c.judge_finalists} picks, considering public votes</li>
  <li><b>Propose → confirm → publish</b> the ${c.public_finalists + c.judge_finalists} finalists</li>
</ol>
<form method="post"><input type="hidden" name="op" value="lock"><button class="btn btn-primary btn-xl" ${phase !== 'closed' || pending?.n ? raw('disabled') : ''} data-confirm="Lock the results? Vote totals become final.">Lock results</button></form>
<h2>Current standings (provisional)</h2>
<table class="table small"><tbody>${standings.results.map((s, i) => html`<tr><td>${i + 1}</td><td>${s.stage_name}</td><td>${s.votes}</td></tr>`)}</tbody></table>`,
      flashFrom(a),
    );
  }

  const results = await loadResults(a, e);
  const byId = new Map(results.map((r) => [r.artistId, r]));
  const pub = determinePublicFinalists(results, c.public_finalists);
  const fPicks = await judgePicks(a, e, 'finalist');
  const tPicks = await judgePicks(a, e, 'tiebreak');
  const judges = [...new Set(fPicks.map((p) => p.judge_email))];
  const agg = aggregateJudgePicks(fPicks.map((p) => ({ judge: p.judge_email, artistId: p.artist_id, rank: p.rank })), c.judge_finalists);
  const tieAgg = aggregateJudgePicks(tPicks.map((p) => ({ judge: p.judge_email, artistId: p.artist_id, rank: p.rank })), Math.max(1, pub.tiedSlots));
  const finalists = await db
    .prepare('SELECT f.*, p.stage_name FROM finalists f JOIN artist_profiles p ON p.artist_id = f.artist_id WHERE f.event_id = ? ORDER BY f.position')
    .bind(e.id)
    .all<{ artist_id: string; source: string; position: number; note: string | null; proposed_by: string; proposed_at: string; confirmed_by: string | null; confirmed_at: string | null; stage_name: string }>();
  const confirmed = finalists.results.length > 0 && finalists.results.every((x) => x.confirmed_at);
  const name = (id: string) => byId.get(id)?.stageName || id;
  const judgeCandidates = results.filter((r) => !pub.clear.includes(r.artistId));
  const suggestedJudge = new Set(agg.filter((x) => !pub.clear.includes(x.artistId)).slice(0, c.judge_finalists).map((x) => x.artistId));
  const suggestedTie = new Set(tieAgg.slice(0, pub.tiedSlots).map((x) => x.artistId));

  const body = html`<h1>Finalist selection</h1>
<p>Results locked ${localTime(e, e.results_locked_at)} by ${e.results_locked_by}.${e.finalists_published_at ? html` <b>Finalists published ${localTime(e, e.finalists_published_at)}</b> · <a href="/${e.id}/finalists" target="_blank">public page</a>` : ''}</p>
<h2>Final verified vote totals</h2>
<table class="table"><thead><tr><th>Rank</th><th>Artist</th><th>Verified votes</th><th></th></tr></thead><tbody>
${results.map((r) => html`<tr class="${pub.clear.includes(r.artistId) ? 'row-win' : pub.tied.includes(r.artistId) ? 'row-tie' : ''}"><td>${r.rank}</td><td>${r.stageName} <small class="muted">${r.regNumber}</small></td><td><b>${r.votes}</b></td>
<td>${pub.clear.includes(r.artistId) ? 'Public-vote finalist' : pub.tied.includes(r.artistId) ? 'Tied at cut-off: judging panel decides' : ''}</td></tr>`)}
</tbody></table>
${pub.tied.length ? html`<div class="notice warn"><b>Tie at the public-vote cut-off.</b> ${pub.tiedSlots} place(s) among ${pub.tied.map(name).join(', ')} must be decided by the ministry judging panel.
${tieAgg.length ? html`<br>Judges' tie-break preferences: ${tieAgg.map((x) => `${name(x.artistId)} (${x.points} pts)`).join(', ')}` : ''}</div>` : ''}

<h2>Judges' selections</h2>
<p class="hint">${judges.length} judge(s) have submitted: ${judges.join(', ') || 'none yet'}. Points: 1st choice = ${c.judge_finalists}, 2nd = ${c.judge_finalists - 1}…</p>
<table class="table small"><thead><tr><th>Artist</th><th>Points</th><th>Judges</th><th>1st choices</th><th>Votes</th></tr></thead><tbody>
${agg.map((x) => html`<tr><td>${name(x.artistId)}${pub.clear.includes(x.artistId) ? ' (already a public finalist)' : ''}</td><td><b>${x.points}</b></td><td>${x.judges}</td><td>${x.firstChoices}</td><td>${byId.get(x.artistId)?.votes ?? ''}</td></tr>`)}
</tbody></table>

${finalists.results.length
    ? html`<h2>Proposed finalists</h2>
<ol class="finalist-list">${finalists.results.map((x) => html`<li><b>${x.stage_name}</b> · ${x.source === 'judges' ? 'Judges' : x.source === 'public_tiebreak' ? 'Public vote (tie resolved by judging panel)' : 'Public vote'}${x.note ? html`<br><small>${x.note}</small>` : ''}</li>`)}</ol>
<p class="hint">Proposed by ${finalists.results[0].proposed_by} ${localTime(e, finalists.results[0].proposed_at)}${confirmed ? html` · Confirmed by ${finalists.results[0].confirmed_by} ${localTime(e, finalists.results[0].confirmed_at)}` : ''}</p>
${!e.finalists_published_at
  ? html`<div class="inline-form">
  ${!confirmed ? html`<form method="post"><input type="hidden" name="op" value="confirm"><button class="btn btn-primary" data-confirm="Confirm these finalists?">Confirm finalists</button></form>` : ''}
  ${confirmed ? html`<form method="post"><input type="hidden" name="op" value="publish"><button class="btn btn-primary btn-xl" data-confirm="Publish the finalists publicly and notify them?">Publish finalists</button></form>` : ''}
  <form method="post"><input type="hidden" name="op" value="reset"><button class="btn btn-outline" data-confirm="Clear this proposal?">Clear proposal</button></form></div>`
  : ''}`
    : ''}

${!e.finalists_published_at
    ? html`<form method="post" class="form-section stack"><h2>${finalists.results.length ? 'Replace proposal' : 'Propose finalists'}</h2><input type="hidden" name="op" value="propose">
<p><b>Public-vote finalists:</b> ${pub.clear.map(name).join(', ') || '—'}</p>
${pub.tied.length
  ? html`<fieldset><legend>Judging panel tie-break: choose ${pub.tiedSlots}</legend>${pub.tied.map((id) => html`<label class="check-row"><input type="checkbox" name="tie_id" value="${id}" ${suggestedTie.has(id) ? raw('checked') : ''}><span>${name(id)} (${byId.get(id)?.votes} votes)</span></label>`)}
  <label>How the panel resolved the tie<input name="note" required placeholder="e.g. Panel of 3 judges voted 2–1 on Jan 22"></label></fieldset>`
  : ''}
<fieldset><legend>Judge-selected finalists: choose ${c.judge_finalists}</legend>
${judgeCandidates.map((r) => html`<label class="check-row"><input type="checkbox" name="judge_id" value="${r.artistId}" ${suggestedJudge.has(r.artistId) ? raw('checked') : ''}><span>${r.stageName}: ${r.votes} votes${agg.find((x) => x.artistId === r.artistId) ? `, ${agg.find((x) => x.artistId === r.artistId)?.points} judge pts` : ''}</span></label>`)}
</fieldset>
<p class="hint">An artist cannot be selected twice. Pre-ticked boxes follow the judges' points; adjust if the panel decided otherwise.</p>
<button class="btn btn-primary">Save proposal</button></form>`
    : ''}
${isSuperAdmin(a.admin) && !e.finalists_published_at ? html`<form method="post" class="danger-zone"><input type="hidden" name="op" value="unlock"><button class="btn btn-link small" data-confirm="Unlock results? This deletes the proposal and the locked totals.">Unlock results (super admin)</button></form>` : ''}`;
  return adminPage(a, e, 'Finalists', body, flashFrom(a));
}

// ---------- Judging (judges) ----------

export async function judgePage(a: AdminCtx, e: EventRec): Promise<Response> {
  const db = a.env.DB;
  const c = e.config;
  const path = `/admin/e/${e.id}/judge`;
  const me = a.admin.email;
  const results = e.results_locked_at ? await loadResults(a, e) : [];
  const pub = determinePublicFinalists(results, c.public_finalists);
  const candidates = results.filter((r) => !pub.clear.includes(r.artistId));

  if (a.req.method === 'POST') {
    if (!e.results_locked_at) return redirect(back(path, undefined, 'Judging opens once results are locked.'));
    if (e.finalists_published_at) return redirect(back(path, undefined, 'Finalists are already published.'));
    const f = await formAll(a.req);
    const t = iso(a.now);
    const picks: string[] = [];
    for (let i = 1; i <= c.judge_finalists; i++) {
      const v = String(f.get(`pick_${i}`) || '');
      if (v) picks.push(v);
    }
    const ties: string[] = [];
    for (let i = 1; i <= pub.tiedSlots; i++) {
      const v = String(f.get(`tie_${i}`) || '');
      if (v) ties.push(v);
    }
    const candIds = new Set(candidates.map((r) => r.artistId));
    if (new Set(picks).size !== picks.length || new Set(ties).size !== ties.length) return redirect(back(path, undefined, 'Please choose a different artist for each place.'));
    if (picks.some((p) => !candIds.has(p)) || ties.some((p) => !pub.tied.includes(p))) return redirect(back(path, undefined, 'Invalid selection.'));
    await db.batch([
      db.prepare('DELETE FROM judge_picks WHERE event_id = ? AND judge_email = ?').bind(e.id, me),
      ...picks.map((id, i) => db.prepare("INSERT INTO judge_picks (event_id, judge_email, kind, artist_id, rank, note, created_at) VALUES (?,?,'finalist',?,?,?,?)").bind(e.id, me, id, i + 1, String(f.get('note') || '').slice(0, 500) || null, t)),
      ...ties.map((id, i) => db.prepare("INSERT INTO judge_picks (event_id, judge_email, kind, artist_id, rank, note, created_at) VALUES (?,?,'tiebreak',?,?,NULL,?)").bind(e.id, me, id, i + 1, t)),
      auditStmt(db, { eventId: e.id, actor: me, action: 'judge.picks', entity: 'event', entityId: e.id, detail: { picks, ties } }, a.now),
    ]);
    return redirect(back(path, 'Your selections were saved. Thank you!'));
  }

  if (!e.results_locked_at) {
    const approved = await db.prepare("SELECT p.stage_name, p.slug, p.category, p.video_url FROM artists a JOIN artist_profiles p ON p.artist_id = a.id WHERE a.event_id = ? AND a.status = 'approved' ORDER BY p.stage_name").bind(e.id).all<{ stage_name: string; slug: string; category: string; video_url: string }>();
    return adminPage(
      a,
      e,
      'Judging',
      html`<h1>Judging</h1><p>Judging opens after public voting closes (${formatLocal(c.voting_closes, e.utc_offset_minutes, c.timezone_label)}) and the results are locked. You can preview the approved performances now.</p>
<ul class="list">${approved.results.map((x) => html`<li><a href="/${e.id}/${x.slug}" target="_blank">${x.stage_name}</a> · ${x.category} · <a href="${x.video_url}" target="_blank" rel="noopener">video ↗</a></li>`)}</ul>`,
      flashFrom(a),
    );
  }
  const mine = await db.prepare('SELECT kind, artist_id, rank FROM judge_picks WHERE event_id = ? AND judge_email = ? ORDER BY rank').bind(e.id, me).all<{ kind: string; artist_id: string; rank: number }>();
  const mineF = new Map(mine.results.filter((x) => x.kind === 'finalist').map((x) => [x.rank, x.artist_id]));
  const mineT = new Map(mine.results.filter((x) => x.kind === 'tiebreak').map((x) => [x.rank, x.artist_id]));
  const select = (name: string, list: typeof candidates, current: string | undefined) =>
    html`<select name="${name}"><option value="">Choose…</option>${list.map((r) => html`<option value="${r.artistId}" ${current === r.artistId ? raw('selected') : ''}>${r.stageName} (${r.votes} votes)</option>`)}</select>`;
  const body = html`<h1>Judging: choose ${c.judge_finalists} finalists</h1>
<p>Public-vote finalists (already selected): <b>${pub.clear.map((id) => results.find((r) => r.artistId === id)?.stageName).join(', ') || '—'}</b></p>
<p class="hint">Please watch each performance and consider the public votes. Choose the ${c.judge_finalists} artists you believe should join the public-vote finalists, in order of preference.</p>
<table class="table small"><thead><tr><th>Artist</th><th>Category</th><th>Verified votes</th><th>Performance</th></tr></thead><tbody>
${candidates.map((r) => html`<tr><td><a href="/${e.id}/${r.slug}" target="_blank">${r.stageName}</a></td><td>${r.category}</td><td>${r.votes}</td><td><a href="${r.videoUrl}" target="_blank" rel="noopener">watch ↗</a></td></tr>`)}
</tbody></table>
${e.finalists_published_at
    ? html`<p class="notice">Finalists have been published. Thank you for judging!</p>`
    : html`<form method="post" class="form-section stack">
${Array.from({ length: c.judge_finalists }, (_, i) => html`<label>Choice ${i + 1}${select(`pick_${i + 1}`, candidates, mineF.get(i + 1))}</label>`)}
${pub.tiedSlots
  ? html`<fieldset><legend>Tie at the public-vote cut-off: choose ${pub.tiedSlots}</legend>
  ${Array.from({ length: pub.tiedSlots }, (_, i) => html`<label>Tie-break choice ${i + 1}${select(`tie_${i + 1}`, candidates.filter((r) => pub.tied.includes(r.artistId)), mineT.get(i + 1))}</label>`)}</fieldset>`
  : ''}
<label>Notes for the panel <span class="optional">(optional)</span><textarea name="note" rows="3"></textarea></label>
<button class="btn btn-primary btn-xl">Save my selections</button></form>`}`;
  return adminPage(a, e, 'Judging', body, flashFrom(a));
}
