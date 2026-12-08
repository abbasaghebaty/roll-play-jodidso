import { first, run } from '../../db.js';
import { searchCharacters } from '../../data/registry/search.js';
import {
  getCharacterById,
  getCharacterByKey,
  getTechniquesByCharacter,
} from '../../data/registry/index.js';
import {
  createSelectionRequest,
  getActiveSelectionRequest,
  validateSelectionRequest,
  updateSelectionSearch,
  setSelectionCandidate,
  completeCharacterSelection,
  cancelSelectionRequest,
} from './requests.js';
import { send, sendKeyboard, answerCallback, deleteMessage, esc } from '../../telegram.js';
import { refreshBattlePanel } from '../ui/panel.js';
import { sendResult } from '../cleanup.js';
import { consumeRateLimit } from '../../rate-limit.js';

const PAGE_SIZE = 5;

function retryText(result) {
  return `⏳ کمی آرام‌تر! چند ثانیه دیگر دوباره تلاش کن (${Math.max(1, result.retryAfter)} ثانیه).`;
}

function cleanupSelectionMessage(env, chatId, messageId) {
  if (!messageId) return Promise.resolve(false);
  return deleteMessage(env, chatId, messageId);
}

function selectionPromptMarkup(requestId) {
  return { inline_keyboard: [[{ text: 'لغو انتخاب', callback_data: `cs:x:${requestId}` }]] };
}

export async function startCharacterSelection(ctx, payload) {
  if (!ctx.private) return send(ctx.env, ctx.chat, 'لینک انتخاب کاراکتر را در پیوی ربات باز کن.');

  const limit = await consumeRateLimit(ctx.env, 'selection_start', ctx.uid);
  if (!limit.allowed) return send(ctx.env, ctx.chat, retryText(limit));

  const previous = await getActiveSelectionRequest(ctx.env, ctx.uid, ctx.chat);
  const result = await createSelectionRequest(ctx.env, {
    payload,
    userId: ctx.uid,
    privateChatId: ctx.chat,
    userName: ctx.uname,
    promptMessageId: ctx.msgId,
  });
  if (!result.ok) {
    return send(ctx.env, ctx.chat,
      result.reason === 'invalid_link'
        ? 'لینک انتخاب معتبر نیست.'
        : 'این لینک مربوط به مسابقه‌ای قدیمی است یا لابی آن بسته شده. از پنل فعلی گروه دوباره وارد شو.');
  }

  // A replacement /start should not leave the previous instruction keyboard
  // behind. Failure to delete it is non-fatal.
  if (previous && previous.request_id !== result.request.request_id) {
    await cleanupSelectionMessage(ctx.env, ctx.chat, previous.prompt_message_id);
  }

  const sent = await sendKeyboard(
    ctx.env,
    ctx.chat,
    'نام فارسی، نام انگلیسی یا کد کاراکتر را بفرست. برای تغییر انتخاب هم می‌توانی کاراکتر دیگری جست‌وجو کنی.',
    selectionPromptMarkup(result.request.request_id),
  );
  await run(ctx.env.DB,
    'UPDATE character_selection_requests SET prompt_message_id=? WHERE request_id=? AND status=\'pending\'',
    sent.result.message_id, result.request.request_id);
}

async function showSearchResults(env, request, query, offset = 0) {
  const result = searchCharacters(query, { limit: PAGE_SIZE, offset });
  if (!result.total) {
    return send(env, request.private_chat_id,
      'کاراکتری با این نام یا کد پیدا نشد. املای دیگری را امتحان کن یا کد اختصاصی را بفرست.');
  }

  const rows = result.items.map(({ character, matchType, distance }) => [{
    text: `${character.name.fa} · ${character.code}`.slice(0, 60),
    callback_data: `cs:s:${request.request_id}:${character.id}`,
  }]);

  const navigation = [];
  if (offset > 0) navigation.push({
    text: 'صفحه قبل',
    callback_data: `cs:p:${request.request_id}:${Math.max(0, offset - PAGE_SIZE)}`,
  });
  if (result.hasMore) navigation.push({
    text: 'صفحه بعد',
    callback_data: `cs:p:${request.request_id}:${offset + PAGE_SIZE}`,
  });
  if (navigation.length) rows.push(navigation);
  rows.push([{ text: 'لغو', callback_data: `cs:x:${request.request_id}` }]);

  const exact = result.items.every((item) => item.matchType !== 'fuzzy');
  const heading = exact ? 'نتایج منطبق:' : 'پیشنهادهای نزدیک (برای انتخاب، خودت روی مورد درست بزن):';
  return sendKeyboard(env, request.private_chat_id,
    `${heading}\nنتیجه ${offset + 1} تا ${offset + result.items.length} از ${result.total}`,
    { inline_keyboard: rows });
}

export async function handleSelectionText(ctx, text) {
  if (!ctx.private) return false;
  const request = await getActiveSelectionRequest(ctx.env, ctx.uid, ctx.chat);
  if (!request) return false;

  const limit = await consumeRateLimit(ctx.env, 'selection_search', ctx.uid);
  if (!limit.allowed) {
    await send(ctx.env, ctx.chat, retryText(limit));
    return true;
  }

  const query = String(text || '').trim();
  if (!query) return send(ctx.env, ctx.chat, 'نام یا کد کاراکتر را بفرست.');
  await updateSelectionSearch(ctx.env, request, query);
  const refreshed = await first(ctx.env.DB,
    'SELECT * FROM character_selection_requests WHERE request_id=?',
    request.request_id);
  await showSearchResults(ctx.env, refreshed, query, 0);
  return true;
}

function renderCharacterConfirmation(character) {
  const techniques = getTechniquesByCharacter(character)
    .map((item) => item.name.fa)
    .join('، ') || 'بدون تکنیک ثبت‌شده';
  return [
    '<b>تأیید کاراکتر</b>',
    `نام: ${esc(character.name.fa)}`,
    `کد: <code>${esc(character.code)}</code>`,
    `❤️ حداکثر HP: ${character.stats.hp}`,
    `🔮 حداکثر NP: ${character.stats.np}`,
    `تکنیک‌ها: ${esc(techniques)}`,
    '',
    'با تأیید، انتخابت در لابی ثبت می‌شود. اگر قبلاً بازیکن این لابی باشی، مقدار فعلی HP و NP فقط در صورت بالاتر بودن از سقف جدید محدود می‌شود.',
  ].join('\n');
}

export async function handleSelectionCallback(query, env) {
  const data = String(query.data || '');
  const message = query.message;
  const userId = query.from?.id;
  if (!message || message.chat?.type !== 'private' || !userId || !data.startsWith('cs:')) {
    return answerCallback(env, query.id, 'این دکمه فقط در پیوی و برای صاحب درخواست معتبر است.', true);
  }

  const limit = await consumeRateLimit(env, 'selection_choice', userId);
  if (!limit.allowed) return answerCallback(env, query.id, retryText(limit), true);

  const [, action, requestId, value] = data.split(':');
  const checked = await validateSelectionRequest(env, requestId, userId, message.chat.id);
  if (!checked.ok) {
    return answerCallback(env, query.id,
      checked.reason === 'expired_request' ? 'مهلت درخواست تمام شده.' :
        checked.reason === 'session_closed' ? 'این لابی بسته شده یا مسابقه تغییر کرده.' :
          'این درخواست دیگر فعال نیست. از پنل فعلی گروه دوباره وارد شو.',
      true);
  }
  const request = checked.request;

  if (action === 'x') {
    await cancelSelectionRequest(env, request);
    await cleanupSelectionMessage(env, message.chat.id, request.prompt_message_id);
    await cleanupSelectionMessage(env, message.chat.id, message.message_id);
    await answerCallback(env, query.id, 'درخواست لغو شد.');
    return send(env, message.chat.id, 'انتخاب کاراکتر لغو شد.');
  }

  if (action === 'p') {
    const offset = Math.max(0, Math.min(10000, Number(value) || 0));
    const current = await first(env.DB,
      'SELECT * FROM character_selection_requests WHERE request_id=?',
      requestId);
    await answerCallback(env, query.id, 'صفحه نتایج');
    return showSearchResults(env, current, current.search_query, offset);
  }

  if (action === 's') {
    const character = getCharacterById(value);
    if (!character || !character.active || character.hidden) {
      return answerCallback(env, query.id, 'این کاراکتر قابل انتخاب نیست.', true);
    }
    const saved = await setSelectionCandidate(env, request, character.key);
    if (!saved) return answerCallback(env, query.id, 'درخواست تغییر کرده؛ دوباره جست‌وجو کن.', true);
    await answerCallback(env, query.id, 'کاراکتر انتخاب شد؛ تأیید نهایی لازم است.');
    return sendKeyboard(env, message.chat.id, renderCharacterConfirmation(character), {
      inline_keyboard: [[
        { text: 'تأیید و ثبت', callback_data: `cs:y:${requestId}` },
        { text: 'لغو', callback_data: `cs:x:${requestId}` },
      ]],
    });
  }

  if (action === 'y') {
    const selected = getCharacterByKey(request.selected_char_key);
    if (!selected || !selected.active || selected.hidden) {
      return answerCallback(env, query.id, 'ابتدا یک کاراکتر معتبر انتخاب کن.', true);
    }
    const result = await completeCharacterSelection(env, request, selected);
    if (!result.applied) {
      return answerCallback(env, query.id, 'ثبت انجام نشد؛ احتمالاً لابی بسته شده یا درخواست هم‌زمان تغییر کرده است.', true);
    }
    await cleanupSelectionMessage(env, message.chat.id, request.prompt_message_id);
    await cleanupSelectionMessage(env, message.chat.id, message.message_id);
    await answerCallback(env, query.id, 'انتخاب ثبت شد.');
    await send(env, message.chat.id,
      `✅ ${esc(selected.name.fa)} برای این مسابقه ثبت شد.\n❤️ ${result.player.hp}/${result.player.max_hp}  🔮 ${result.player.np}/${result.player.max_np}`);
    await refreshBattlePanel(env, request.chat_id);
    // Persistence succeeded before this group status update; a Telegram
    // failure here must not cause the selection to be reported as failed.
    try {
      await sendResult(env, request.chat_id,
        `✅ ${esc(result.player.name)} کاراکتر ${esc(selected.name.fa)} را انتخاب کرد.`);
    } catch (error) {
      console.error('selection group confirmation failed:', error?.message || error);
    }
    return;
  }

  return answerCallback(env, query.id, 'عملیات انتخاب ناشناخته است.', true);
}
