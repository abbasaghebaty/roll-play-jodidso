import test from 'node:test';
import assert from 'node:assert/strict';
import { pollOnce } from '../scripts/local-polling.js';

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
  };
}

test('pollOnce forwards updates sequentially and advances offset after acknowledgements', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/getUpdates')) {
      const updateId = calls.filter((call) => call.url.includes('/getUpdates')).length === 1 ? 40 : 41;
      return jsonResponse(200, {
        ok: true,
        result: [{ update_id: updateId, message: { text: updateId === 40 ? '/start' : '/help' } }],
      });
    }
    return jsonResponse(200, { ok: true });
  };

  let offset = 40;
  offset = await pollOnce({
    token: 'test-token',
    offset,
    workerUrl: 'http://127.0.0.1:8787/',
    secretToken: 'local-secret',
    fetchImpl,
  });
  offset = await pollOnce({
    token: 'test-token',
    offset,
    workerUrl: 'http://127.0.0.1:8787/',
    secretToken: 'local-secret',
    fetchImpl,
  });

  assert.equal(offset, 42);
  assert.equal(calls.length, 4);
  assert.match(calls[0].url, /getUpdates$/);
  assert.equal(JSON.parse(calls[1].options.body).update_id, 40);
  assert.equal(JSON.parse(calls[3].options.body).update_id, 41);
  assert.equal(calls[1].options.headers['X-Telegram-Bot-Api-Secret-Token'], 'local-secret');
});

test('pollOnce does not advance past an update the local Worker rejects', async () => {
  let workerCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/getUpdates')) {
      return jsonResponse(200, { ok: true, result: [{ update_id: 73, message: { text: 'hello' } }] });
    }
    workerCalls += 1;
    return jsonResponse(500, { ok: false });
  };

  await assert.rejects(
    pollOnce({ token: 'test-token', offset: 73, fetchImpl }),
    /Local Worker returned HTTP 500/
  );
  assert.equal(workerCalls, 1);
});

test('pollOnce handles an empty Telegram update batch without changing offset', async () => {
  const fetchImpl = async () => jsonResponse(200, { ok: true, result: [] });
  assert.equal(await pollOnce({ token: 'test-token', offset: 12, fetchImpl }), 12);
});
