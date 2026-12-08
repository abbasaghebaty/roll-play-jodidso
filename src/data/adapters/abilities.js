// Read-only projection from canonical attack/defense catalogs to the shared Ability contract.
export function adaptTechniqueToAbility(technique, { allowedCharacterIds = [] } = {}) {
  if (!technique) return null;
  const kind = technique.kind || 'normal';
  const registeredOnly = technique.runtimeStatus === 'registered_only';
  const targetMode = technique.targeting === 'revealability' ? 'custom'
    : kind === 'aoe' ? 'all_enemies' : 'single_enemy';
  return {
    id: technique.id, code: technique.code, key: technique.key, name: technique.name,
    category: 'attack',
    owners: { mode: 'allowlist', characterIds: [...new Set(allowedCharacterIds)] },
    conditions: [],
    targeting: { mode: targetMode, selection: kind === 'aoe' ? 'automatic' : targetMode === 'custom' ? 'automatic' : 'manual' },
    cost: { mode: 'legacy', resource: 'np', resolver: 'techNpCost' },
    effects: [{ type: 'damage', resolver: 'techDamage' }],
    execution: registeredOnly ? { mode: 'multi_stage' } : { mode: 'legacy', handler: 'legacy.attack' },
    executionStatus: registeredOnly ? 'registered_only' : 'live',
    config: { legacy: {
      rank: technique.rank, base: technique.base, kind,
      free: technique.free === true, test: technique.test === true,
      runtimeStatus: technique.runtimeStatus || 'live',
      targeting: technique.targeting || 'single',
      attackType: technique.attackType || 'physical',
    } },
    active: technique.active === true,
  };
}

export function adaptDefenseToAbility(defense) {
  if (!defense) return null;
  return {
    id: defense.id, code: defense.code, key: defense.key, name: defense.name,
    category: 'defense', owners: { mode: 'any' }, conditions: [],
    targeting: { mode: 'self', selection: 'automatic' },
    cost: { mode: 'none' },
    effects: [{ type: 'defense', resolver: 'defenseValue' }],
    execution: { mode: 'legacy', handler: 'legacy.defend' },
    executionStatus: 'live',
    config: { legacy: { rank: defense.rank, base: defense.base, perDie: defense.perDie } },
    active: defense.active === true,
  };
}
