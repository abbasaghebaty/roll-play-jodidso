import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTER_CATALOG } from '../src/data/catalog/characters/index.js';
import { TECHNIQUE_CATALOG } from '../src/data/catalog/techniques/index.js';
import { JUJUTSU_SPECIAL_ABILITIES } from '../src/data/catalog/abilities/jujutsu.js';
import { CHARACTERS } from '../src/data/characters.js';
import { TECHNIQUES } from '../src/data/techniques.js';
import { validateCatalog } from '../src/data/validation/index.js';
import { getAbilitiesByCharacter, getAbilityByKey } from '../src/data/registry/abilities.js';
import { getCharacterByCode } from '../src/data/registry/characters.js';
import { techDamage, techNpCost } from '../src/game/rules/attack.js';
import { planAbility } from '../src/game/planning/ability.js';

const byKey = (key) => CHARACTER_CATALOG.find((item) => item.key === key);

test('all seven specified characters have exact resources and stable numeric codes', () => {
  const expected = {
    yaga: [195, 190, '001'], shoko: [185, 190, '002'],
    kusakabe: [190, 195, '003'], nanami: [195, 195, '004'],
    mei_mei: [190, 195, '005'], ui_ui: [170, 170, '006'],
    utahime: [185, 185, '007'],
  };
  for (const [key, [hp, np, code]] of Object.entries(expected)) {
    const character = byKey(key);
    assert.ok(character, key);
    assert.deepEqual(character.stats, { hp, np });
    assert.equal(character.code, code);
    assert.equal(CHARACTERS[key].hp, hp);
    assert.equal(CHARACTERS[key].np, np);
  }
  assert.equal(CHARACTER_CATALOG.filter((item) => ['yaga', 'shoko'].includes(item.key)).length, 2);
  assert.equal(byKey('yaga').id, 'char_jjk_yaga');
  assert.equal(byKey('shoko').id, 'char_jjk_shoko');
  assert.equal(getCharacterByCode('YAGA').key, 'yaga');
  assert.equal(getCharacterByCode('SHOKO').key, 'shoko');
});

test('Yaga and Shoko existing attack records are updated rather than duplicated', () => {
  assert.deepEqual(
    { rank: TECHNIQUES.yaga_reinforced_punch.rank, damage: techDamage(TECHNIQUES.yaga_reinforced_punch, 1) },
    { rank: 'ash', damage: 15 },
  );
  assert.deepEqual(
    { rank: TECHNIQUES.yaga_doll_rush.rank, damage: techDamage(TECHNIQUES.yaga_doll_rush, 1), kind: TECHNIQUES.yaga_doll_rush.kind },
    { rank: 'wound', damage: 20, kind: 'normal' },
  );
  assert.deepEqual(
    { rank: TECHNIQUES.shoko_blade.rank, damage: techDamage(TECHNIQUES.shoko_blade, 1) },
    { rank: 'scratch', damage: 10 },
  );
  assert.equal(TECHNIQUES.yaga_doll_rush.runtimeStatus, 'registered_only');
  assert.equal(techNpCost(TECHNIQUES.punch_kick, 5), 0);
});

test('all standard single-target attack ranks and character ownership are preserved', () => {
  const expected = {
    punch_kick: 'pain',
    kusakabe_katana_cut: 'ash',
    kusakabe_moon_drawing: 'shadow',
    kusakabe_misty_moon: 'blood',
    nanami_cleaver: 'ash',
    nanami_reinforced_punch: 'wound',
    mei_mei_blade_spin: 'wound',
    mei_mei_axe_cut: 'blood',
    mei_mei_multi_axe: 'shadow',
    ui_ui_reinforced_punch: 'scratch',
    utahime_reinforced_punch: 'ash',
    utahime_purification_dance: 'wound',
  };
  for (const [key, rank] of Object.entries(expected)) assert.equal(TECHNIQUES[key].rank, rank, key);
  for (const character of CHARACTER_CATALOG.filter((item) => ['yaga','shoko','kusakabe','nanami','mei_mei','ui_ui','utahime'].includes(item.key))) {
    assert.ok(character.techniqueIds.length > 0, character.key);
    for (const id of character.techniqueIds) assert.ok(TECHNIQUE_CATALOG.some((technique) => technique.id === id));
  }
  assert.ok(byKey('kusakabe').techniqueIds.includes('tech_jjk_kusakabe_katana_cut'));
  assert.ok(byKey('nanami').techniqueIds.includes('tech_jjk_nanami_cleaver'));
});

test('registered-only mechanics remain typed, owned, and non-executable', () => {
  const expectedKeys = [
    'jjk_yaga_panda', 'jjk_yaga_doll_puppet', 'jjk_yaga_panda_strike',
    'jjk_shoko_rct', 'jjk_shoko_reversal_output',
    'jjk_kusakabe_quick_draw', 'jjk_kusakabe_new_shadow_domain',
    'jjk_nanami_black_flash', 'jjk_mei_mei_bird_strike', 'jjk_mei_mei_crow',
    'jjk_ui_ui_teleport', 'jjk_ui_ui_soul_transfer',
    'jjk_utahime_forbidden_area', 'jjk_utahime_curtain',
  ];
  for (const key of expectedKeys) {
    const ability = getAbilityByKey(key);
    assert.ok(ability, key);
    assert.equal(ability.executionStatus, 'registered_only');
    assert.equal(ability.execution.mode, 'multi_stage');
    assert.ok(ability.owners.characterIds.length === 1);
  }
  assert.ok(getAbilitiesByCharacter('yaga').some((item) => item.key === 'jjk_yaga_panda'));
  assert.ok(getAbilitiesByCharacter('ui_ui').some((item) => item.key === 'jjk_ui_ui_soul_transfer'));
  assert.equal(getAbilityByKey('jjk_ui_ui_teleport').config.uses, 2);
});

test('Panda preserves every supplied core cost, HP and delay without deriving new core rules', () => {
  const panda = getAbilityByKey('jjk_yaga_panda');
  assert.deepEqual(panda.config.activationCostTable, [
    { cores: 1, hp: 50, np: 30 },
    { cores: 2, hp: 60, np: 45 },
    { cores: 3, hp: 70, np: 50 },
  ]);
  assert.equal(panda.config.activationNpPerCore, 15);
  assert.deepEqual(panda.config.activationDelayRounds, [
    { cores: 1, rounds: 1 }, { cores: 2, rounds: 2 }, { cores: 3, rounds: 3 },
  ]);
  assert.match(panda.config.sourceConflict, /conflicts/);
});

test('ability metadata retains target, defense, buff and special-technique restrictions', () => {
  assert.equal(getAbilityByKey('jjk_shoko_rct').cost.amount, 25);
  assert.equal(getAbilityByKey('jjk_shoko_rct').cost.perTarget, true);
  assert.equal(getAbilityByKey('jjk_nanami_black_flash').config.defense, 'simple_cover_only');
  assert.equal(getAbilityByKey('jjk_mei_mei_bird_strike').config.defense, 'absolute_displacement_only');
  assert.equal(getAbilityByKey('jjk_utahime_forbidden_area').cost.amount, 15);
  assert.equal(getAbilityByKey('jjk_ui_ui_soul_transfer').config.positiveResultsPerRound, 3);
  assert.equal(getAbilityByKey('jjk_ui_ui_soul_transfer').config.npPerControlRound, 15);
});

test('custom-target mechanics fail planning as unsupported rather than being treated as attacks', () => {
  const result = planAbility({
    ability: getAbilityByKey('jjk_shoko_rct'),
    actor: { user_id: 1 },
    context: { game: { status: 'active' }, players: [
      { user_id: 1, char_key: 'shoko', name: 'Shoko', team: 'A', alive: 1, hp: 100, np: 100, max_hp: 185, max_np: 190 },
      { user_id: 2, char_key: 'yaga', name: 'Yaga', team: 'A', alive: 1, hp: 100, np: 100, max_hp: 195, max_np: 190 },
    ] },
  });
  assert.equal(result.status, 'unsupported');
});

test('all catalog references, IDs, codes and ability ownership validate', () => {
  assert.deepEqual(validateCatalog(), []);
  const ids = JUJUTSU_SPECIAL_ABILITIES.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(JUJUTSU_SPECIAL_ABILITIES.map((item) => item.code)).size, ids.length);
});
