// Minimal authenticated health report for operational monitoring.
// Never includes tokens, message text from players or unauthenticated data.
import { first } from './db.js';
import { cut } from './log.js';

export async function healthReport(env) {
  const report = {
    ok: false,
    checked_at: new Date().toISOString(),
    db: false,
    active_games: null,
    stuck_turns: null,
    pending_defenses: null,
    processing_updates: null,
    last_error: null,
    warnings: [],
  };

  try {
    await first(env.DB, 'SELECT 1 AS ok');
    report.db = true;
  } catch (error) {
    report.warnings.push('db_unavailable');
    report.last_error = { message: truncate(error?.message || error, 200) };
    return report;
  }

  try {
    const row = await first(env.DB, "SELECT COUNT(*) AS n FROM games WHERE status='active'");
    report.active_games = Number(row?.n || 0);
  } catch {
    report.warnings.push('games_query_failed');
  }

  try {
    const row = await first(env.DB,
      `SELECT COUNT(*) AS n FROM games g
       WHERE g.status='active'
         AND NOT EXISTS (
           SELECT 1 FROM players p
           WHERE p.chat_id=g.chat_id AND p.user_id=g.turn_user
             AND p.alive=1 AND p.departed=0
         )`);
    report.stuck_turns = Number(row?.n || 0);
    if (report.stuck_turns > 0) report.warnings.push('stuck_turns_detected');
  } catch {
    report.warnings.push('turn_health_query_failed');
  }

  try {
    const row = await first(env.DB, 'SELECT COUNT(*) AS n FROM pending');
    report.pending_defenses = Number(row?.n || 0);
  } catch {
    report.warnings.push('pending_query_failed');
  }

  try {
    const row = await first(env.DB,
      "SELECT COUNT(*) AS n FROM processed_updates WHERE status='processing'");
    report.processing_updates = Number(row?.n || 0);
    if (report.processing_updates > 0) report.warnings.push('unfinished_updates_present');
  } catch {
    // Older databases before migration 0004.
  }

  try {
    const row = await first(env.DB,
      "SELECT ts,text FROM logs WHERE kind='error' ORDER BY id DESC LIMIT 1");
    if (row) report.last_error = { ts: row.ts, message: truncate(row.text, 200) };
  } catch {
    // Logs are optional for health.
  }

  report.ok = true;
  return report;
}

function truncate(value, max) {
  return cut(value, max);
}
