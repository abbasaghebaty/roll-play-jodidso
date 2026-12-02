// Canonical base-value ranks and NP-cost rules for buffs.
// ---------- رنک‌های پایه باف ----------
export const BUFF_RANKS = Object.freeze({
  simple: Object.freeze({ id: "simple", name: "ساده", baseValue: 5, free: true }),
  super: Object.freeze({ id: "super", name: "سوپر", baseValue: 10 }),
  reinforced: Object.freeze({ id: "reinforced", name: "تقویت‌شده", baseValue: 15 }),
  special: Object.freeze({ id: "special", name: "ویژه", baseValue: 25 })
});

// دریافت مقدار پایه سطح باف؛ برای شناسه ناشناخته null برمی‌گرداند.
export function getBuffRankBaseValue(rankId) {
  return BUFF_RANKS[rankId]?.baseValue ?? null;
}

// هزینه باف غیرساده: نصف مقدار باف، گرد به پایین‌ترین مضرب ۵.
// سطح ساده همیشه رایگان است؛ این تابع فقط هزینه را محاسبه می‌کند و منبعی را تغییر نمی‌دهد.
export function buffNpCost(buffValue, rankId) {
  const rank = BUFF_RANKS[rankId];
  if (!rank) throw new RangeError('unknown buff rank: ' + String(rankId));
  if (typeof buffValue !== 'number' || !Number.isFinite(buffValue) || buffValue < 0) {
    throw new RangeError('buff value must be a finite non-negative number');
  }
  if (rank.free === true) return 0;
  return Math.floor((buffValue / 2) / 5) * 5;
}
