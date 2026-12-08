// پاک‌سازی پیام‌های قدیمی ربات در گروه تا گروه پر نشود.
// مالک واحد چرخه‌ی عمر پیام‌های موقت (bot_msgs) همین ماژول است:
// - result: نتیجه‌ی حمله/دفاع (فقط آخرین نتیجه می‌ماند)
// - prompt: پیام نوبت با دکمه‌ها (فقط آخرین پیام نوبت می‌ماند)
// - def:<user_id>: پیام دفاع همان بازیکن
import { all, first, run } from '../db.js';
import { send, sendKeyboard, deleteMessage } from '../telegram.js';

// هیچ‌وقت نباید بازی را خراب کند؛ هر خطایی فقط لاگ می‌شود.
async function deleteRows(env, chat, rows) {
  for (const row of rows) {
    await deleteMessage(env, chat, row.message_id);
    try {
      await run(env.DB, 'DELETE FROM bot_msgs WHERE id=?', row.id);
    } catch (error) {
      console.error('Could not remove tracked bot message row:', error?.message || error);
    }
  }
}

export async function trackMessage(env, chat, messageId, kind) {
  if (!messageId || !kind) return;
  try {
    await run(env.DB, 'INSERT INTO bot_msgs (chat_id, message_id, kind) VALUES (?,?,?)', chat, messageId, kind);
  } catch (error) {
    console.error('Could not track bot message:', error?.message || error);
  }
}

async function rotate(env, chat, messageId, kind) {
  try {
    if (!messageId) return;
    const old = await all(env.DB,
      'SELECT id, message_id FROM bot_msgs WHERE chat_id=? AND kind=?', chat, kind);
    await run(env.DB, 'INSERT INTO bot_msgs (chat_id, message_id, kind) VALUES (?,?,?)', chat, messageId, kind);
    await deleteRows(env, chat, old);
  } catch (e) {
    console.error('rotate failed (did you create bot_msgs?):', e?.message || e);
  }
}

// پاک‌کردن نتیجه‌ی قبلی پیش از شروع تاس بعدی؛ فقط پیام‌های نتیجه‌ی ثبت‌شده حذف می‌شوند.
export async function clearResults(env, chat) {
  try {
    const old = await all(env.DB,
      'SELECT id, message_id FROM bot_msgs WHERE chat_id=? AND kind=?', chat, 'result');
    await deleteRows(env, chat, old);
  } catch (e) {
    console.error('clearResults failed:', e?.message || e);
  }
}

export async function sendResult(env, chat, text, replyTo) {
  const r = await send(env, chat, text, replyTo);
  await rotate(env, chat, r.result?.message_id, 'result');
  return r;
}

export async function sendPrompt(env, chat, text, markup) {
  const r = await sendKeyboard(env, chat, text, markup);
  await rotate(env, chat, r.result?.message_id, 'prompt');
  return r;
}

// حذف همه‌ی پیام‌های ردیابی‌شده‌ی یک نوع مشخص (مثلاً پیام نوبت).
export async function clearTrackedKind(env, chat, kind) {
  try {
    const rows = await all(env.DB,
      'SELECT id, message_id FROM bot_msgs WHERE chat_id=? AND kind=?', chat, kind);
    await deleteRows(env, chat, rows);
    return rows.length;
  } catch (e) {
    console.error('clearTrackedKind failed:', e?.message || e);
    return 0;
  }
}

export async function clearTurnPrompt(env, chat) {
  return clearTrackedKind(env, chat, 'prompt');
}

export async function clearAllDefensePrompts(env, chat) {
  try {
    const rows = await all(env.DB,
      "SELECT id, message_id FROM bot_msgs WHERE chat_id=? AND kind LIKE 'def:%'", chat);
    await deleteRows(env, chat, rows);
    return rows.length;
  } catch (e) {
    console.error('clearAllDefensePrompts failed:', e?.message || e);
    return 0;
  }
}

// حذف یک پیام مشخص (مثلاً پیام نوبتی که کارش تمام شده)
export async function dropMessage(env, chat, messageId) {
  try {
    await deleteMessage(env, chat, messageId);
    await run(env.DB, 'DELETE FROM bot_msgs WHERE chat_id=? AND message_id=?', chat, messageId);
  } catch (e) {
    console.error('dropMessage failed:', e?.message || e);
  }
}

// Permanently remove the pinned lobby/battle panel message tracked in battle_ui.
// Used only when a game is recreated; normal game end keeps the panel visible.
export async function clearBattlePanel(env, chat) {
  try {
    const row = await first(env.DB, 'SELECT message_id FROM battle_ui WHERE chat_id=?', chat);
    if (row?.message_id) await deleteMessage(env, chat, row.message_id);
    await run(env.DB, 'DELETE FROM battle_ui WHERE chat_id=?', chat);
  } catch (e) {
    console.error('clearBattlePanel failed:', e?.message || e);
  }
}

// پاک کردن همه‌ی پیام‌های ردیابی‌شده‌ی این چت (مثلاً بعد از لغو بازی)
export async function purgeAll(env, chat) {
  try {
    const old = await all(env.DB, 'SELECT id, message_id FROM bot_msgs WHERE chat_id=?', chat);
    await deleteRows(env, chat, old);
  } catch (e) {
    console.error('purgeAll failed:', e?.message || e);
  }
}
