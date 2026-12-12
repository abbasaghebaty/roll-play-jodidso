// Local Telegram Long Polling bridge.
// Polls Telegram from this machine and forwards each update to the local Wrangler Worker.
// No public URL or inbound network port is required.
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const TELEGRAM_API = 'https://api.telegram.org';
const DEFAULT_WORKER_URL = 'http://127.0.0.1:8787/';
const POLL_TIMEOUT_SECONDS = 25;
const REQUEST_TIMEOUT_MS = 35_000;

function telegramError(method, status, description, retryAfter = null) {
  const error = new Error(`Telegram ${method} failed (${status}): ${description || 'unknown error'}`);
  error.retryAfter = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null;
  return error;
}

export async function callTelegram(token, method, payload, fetchImpl = fetch) {
  const response = await fetchImpl(`${TELEGRAM_API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  let body = null;
  try {
    body = await response.json();
  } catch {
    // Keep the failure generic if Telegram did not return JSON.
  }

  if (!response.ok || !body?.ok) {
    throw telegramError(
      method,
      response.status,
      body?.description || 'request failed',
      Number(body?.parameters?.retry_after || 0)
    );
  }
  return body.result;
}

export async function forwardUpdate(update, {
  workerUrl = DEFAULT_WORKER_URL,
  secretToken = '',
  fetchImpl = fetch,
} = {}) {
  const headers = { 'content-type': 'application/json' };
  if (secretToken) headers['X-Telegram-Bot-Api-Secret-Token'] = secretToken;

  const response = await fetchImpl(workerUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(update),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Local Worker returned HTTP ${response.status}; update will be retried.`);
  }
}

export async function pollOnce({
  token,
  offset,
  workerUrl = DEFAULT_WORKER_URL,
  secretToken = '',
  fetchImpl = fetch,
}) {
  const updates = await callTelegram(token, 'getUpdates', {
    ...(Number.isInteger(offset) ? { offset } : {}),
    timeout: POLL_TIMEOUT_SECONDS,
    limit: 1,
  }, fetchImpl);

  if (!Array.isArray(updates)) throw new Error('Telegram returned an invalid getUpdates result.');

  let nextOffset = offset;
  for (const update of updates) {
    if (!Number.isInteger(update?.update_id)) {
      throw new Error('Telegram returned an update without a valid update_id.');
    }

    // Advance only after the local Worker acknowledges this update.
    // If forwarding fails, the caller keeps the previous offset and Telegram
    // returns this update again on the next getUpdates request.
    await forwardUpdate(update, { workerUrl, secretToken, fetchImpl });
    nextOffset = update.update_id + 1;
    console.log(`Processed Telegram update ${update.update_id}`);
  }
  return nextOffset;
}

export async function runPolling({
  token = process.env.BOT_TOKEN,
  workerUrl = process.env.LOCAL_WORKER_URL || DEFAULT_WORKER_URL,
  secretToken = process.env.WEBHOOK_SECRET || '',
} = {}) {
  if (!token) throw new Error('BOT_TOKEN is missing. Add it to .dev.vars before starting local polling.');

  let stopping = false;
  const stop = () => { stopping = true; };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  // getUpdates cannot be used while a webhook is configured. Keep queued
  // updates; do not discard messages that arrived before local startup.
  await callTelegram(token, 'deleteWebhook', { drop_pending_updates: false });
  console.log('Telegram webhook disabled for this bot. Starting local Long Polling.');
  console.log(`Forwarding updates to ${workerUrl}`);
  console.log('Press Ctrl+C to stop polling.');

  let offset;
  let backoffMs = 1000;
  while (!stopping) {
    try {
      offset = await pollOnce({ token, offset, workerUrl, secretToken });
      backoffMs = 1000;
    } catch (error) {
      if (stopping) break;
      const retryMs = error?.retryAfter
        ? Math.max(1000, error.retryAfter * 1000)
        : backoffMs;
      console.error(`Polling/forwarding failed: ${error?.message || error}`);
      await sleep(retryMs);
      backoffMs = Math.min(backoffMs * 2, 30_000);
    }
  }

  console.log('Local Long Polling stopped.');
}

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  runPolling().catch((error) => {
    console.error(error?.message || error);
    process.exitCode = 1;
  });
}
