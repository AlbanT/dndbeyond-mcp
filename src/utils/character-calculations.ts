/**
 * Shared character calculation utilities used by both tools and resources.
 * These are the canonical implementations for ability scores, AC, HP, and level.
 */

import type {
  DdbCharacter,
  DdbAbilityScore,
  DdbModifier,
  DdbSpell,
} from "../types/character.js";

/** Every spell on the character: class spells plus race/background/item/feat spells. */
export function getAllSpells(char: DdbCharacter): DdbSpell[] {
  return [
    ...(char.classSpells ?? []).flatMap((cs) => cs.spells ?? []),
    ...(char.spells?.class ?? []),
    ...(char.spells?.race ?? []),
    ...(char.spells?.background ?? []),
    ...(char.spells?.item ?? []),
    ...(char.spells?.feat ?? []),
    ...(char.subclassSpells ?? []),
  ];
}

/**
 * Spells the character can cast right now, deduplicated by name: cantrips (DDB never flags
 * those as prepared), prepared and always-prepared spells, every spell of a known-spells class
 * (Warlock, Bard, Sorcerer: DDB leaves them unflagged too), and feat spells (e.g. Magic
 * Initiate, also unflagged).
 */
export function getUsableSpells(char: DdbCharacter): DdbSpell[] {
  const alwaysUsable = new Set<DdbSpell>(char.spells?.feat ?? []);
  for (const group of char.classSpells ?? []) {
    if (!preparesSpells(char, group)) for (const spell of group.spells ?? []) alwaysUsable.add(spell);
  }

  const byName = new Map<string, DdbSpell>();
  for (const spell of getAllSpells(char)) {
    const usable =
      spell.definition.level === 0 || spell.prepared || spell.alwaysPrepared || alwaysUsable.has(spell);
    if (usable && !byName.has(spell.definition.name)) byName.set(spell.definition.name, spell);
  }
  return [...byName.values()];
}

/**
 * Whether the class behind a classSpells group prepares its spells. Uses the class's
 * spellPrepareType; without it, a group with no prepared spell is taken as known spells.
 */
function preparesSpells(
  char: DdbCharacter,
  group: NonNullable<DdbCharacter["classSpells"]>[number],
): boolean {
  const cls = char.classes?.find((c) => c.id === group.characterClassId);
  const prepareType = cls?.definition.spellPrepareType;
  if (prepareType !== undefined) return prepareType === 1;
  return (group.spells ?? []).some((s) => s.prepared || s.alwaysPrepared);
}

export const ABILITY_NAMES = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];

// Maps stat ID (1-6) to the subType prefix used in D&D Beyond modifiers
export const ABILITY_SUBTYPE_MAP: Record<number, string> = {
  1: "strength-score",
  2: "dexterity-score",
  3: "constitution-score",
  4: "intelligence-score",
  5: "wisdom-score",
  6: "charisma-score",
};

export function calculateAbilityModifier(score: number): string {
  const modifier = Math.floor((score - 10) / 2);
  return modifier >= 0 ? `+${modifier}` : `${modifier}`;
}

export function sumModifierBonuses(
  modifiers: Record<string, DdbModifier[]>,
  subType: string
): number {
  let total = 0;
  for (const list of Object.values(modifiers)) {
    if (!Array.isArray(list)) continue;
    for (const mod of list) {
      if (mod.type === "bonus" && mod.subType === subType && mod.value != null) {
        total += mod.value;
      }
    }
  }
  return total;
}

export function computeFinalAbilityScore(
  base: DdbAbilityScore[],
  bonus: DdbAbilityScore[],
  override: DdbAbilityScore[],
  modifiers: Record<string, DdbModifier[]>,
  id: number
): number {
  const overrideValue = override.find((s) => s.id === id)?.value;
  if (overrideValue !== null && overrideValue !== undefined) return overrideValue;

  const baseValue = base.find((s) => s.id === id)?.value ?? 10;
  const bonusValue = bonus.find((s) => s.id === id)?.value ?? 0;
  const modifierBonus = sumModifierBonuses(modifiers, ABILITY_SUBTYPE_MAP[id] ?? "");
  return baseValue + bonusValue + modifierBonus;
}

export function computeLevel(char: DdbCharacter): number {
  return (char.classes ?? []).reduce((sum, cls) => sum + cls.level, 0);
}

export function calculateMaxHp(char: DdbCharacter): number {
  if (char.overrideHitPoints != null) return char.overrideHitPoints;
  // baseHitPoints holds the hit dice rolls only. DDB adds the CON modifier and any
  // per-level bonus (Tough, Dwarven Toughness) once per character level on top.
  const perLevel = abilityModifier(char, 3) + sumModifierBonuses(char.modifiers ?? {}, "hit-points-per-level");
  return (char.baseHitPoints ?? 0) + (char.bonusHitPoints ?? 0) + perLevel * computeLevel(char);
}

/** Final ability modifier for stat id 1-6, including racial, feat and item bonuses. */
function abilityModifier(char: DdbCharacter, statId: number): number {
  const score = computeFinalAbilityScore(
    char.stats ?? [], char.bonusStats ?? [], char.overrideStats ?? [], char.modifiers ?? {}, statId,
  );
  return Math.floor((score - 10) / 2);
}

export function calculateCurrentHp(char: DdbCharacter): number {
  const max = calculateMaxHp(char);
  return max - char.removedHitPoints;
}

export function calculateAc(char: DdbCharacter): number {
  const dexMod = abilityModifier(char, 2);

  // Find equipped armor and shields
  let baseAc = 10;
  let armorType: "heavy" | "medium" | "light" | "none" = "none";
  let shieldBonus = 0;

  for (const item of char.inventory ?? []) {
    if (!item.equipped) continue;

    const def = item.definition;
    const itemType = def.type?.toLowerCase() || "";
    const filterType = def.filterType?.toLowerCase() || "";
    const name = def.name?.toLowerCase() || "";

    // DDB often leaves `type` empty ("Scale Mail", "Hide", some shields): armorTypeId is reliable.
    const isShield =
      def.armorTypeId === 4 || itemType.includes("shield") || (filterType === "armor" && name.includes("shield"));
    if (isShield) {
      shieldBonus = def.armorClass ?? 2;
      continue;
    }

    const isArmor = [1, 2, 3].includes(def.armorTypeId ?? 0) || itemType.includes("armor");
    if (!isArmor) continue;

    baseAc = def.armorClass ?? 10;
    if (def.armorTypeId === 3 || filterType.includes("heavy") || itemType.includes("heavy")) {
      armorType = "heavy";
    } else if (def.armorTypeId === 2 || filterType.includes("medium") || itemType.includes("medium")) {
      armorType = "medium";
    } else {
      armorType = "light"; // also the default when the type is unclear
    }
  }

  // Apply DEX modifier based on armor type
  let finalAc = baseAc;
  if (armorType === "none") {
    finalAc = calculateUnarmoredAc(char, dexMod);
  } else if (armorType === "light") {
    finalAc = baseAc + dexMod;
  } else if (armorType === "medium") {
    finalAc = baseAc + Math.min(dexMod, 2);
  } else if (armorType === "heavy") {
    finalAc = baseAc; // No DEX bonus
  }

  // Add shield bonus
  finalAc += shieldBonus;

  // Add AC modifiers from features/spells
  const acBonus = sumModifierBonuses(char.modifiers, "armor-class")
    + sumModifierBonuses(char.modifiers, armorType === "none" ? "unarmored-armor-class" : "armored-armor-class");

  finalAc += acBonus;

  return finalAc;
}

/**
 * AC without armor: 10 + DEX + the best "set unarmored-armor-class" modifier. That modifier is
 * either a fixed amount (natural armor: Lizardfolk 3, Tortle 7) or an ability modifier via
 * statId (Unarmored Defense: Barbarian CON, Monk WIS). An "ignore unarmored-dex-ac-bonus"
 * modifier (Tortle) drops the DEX term.
 */
function calculateUnarmoredAc(char: DdbCharacter, dexMod: number): number {
  const mods = Object.values(char.modifiers ?? {}).flatMap((list) => (Array.isArray(list) ? list : []));
  const setMods = mods.filter((m) => m.type === "set" && m.subType === "unarmored-armor-class");
  const ignoreDex = mods.some((m) => m.type === "ignore" && m.subType === "unarmored-dex-ac-bonus");

  let extra = 0;
  if (setMods.length > 0) {
    extra = Math.max(...setMods.map((m) => m.value ?? (m.statId ? abilityModifier(char, m.statId) : 0)));
  } else {
    // Older payloads without the modifier: fall back to the class name.
    const classes = char.classes ?? [];
    if (classes.some((c) => c.definition.name === "Barbarian")) extra = abilityModifier(char, 3);
    else if (classes.some((c) => c.definition.name === "Monk")) extra = abilityModifier(char, 5);
  }

  return 10 + (ignoreDex ? 0 : dexMod) + extra;
}

// ---------------------------------------------------------------------------
// Spell slots
// ---------------------------------------------------------------------------
// D&D Beyond's API returns spellSlots/pactMagic with `used` counts but always
// `available: 0` — the web app derives the real totals from class spellRules.

/** PHB multiclass spellcaster table, indexed by caster level (0-20). */
const MULTICLASS_SPELL_SLOTS: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 0, 0, 0, 0, 0, 0],
  [3, 0, 0, 0, 0, 0, 0, 0, 0],
  [4, 2, 0, 0, 0, 0, 0, 0, 0],
  [4, 3, 0, 0, 0, 0, 0, 0, 0],
  [4, 3, 2, 0, 0, 0, 0, 0, 0],
  [4, 3, 3, 0, 0, 0, 0, 0, 0],
  [4, 3, 3, 1, 0, 0, 0, 0, 0],
  [4, 3, 3, 2, 0, 0, 0, 0, 0],
  [4, 3, 3, 3, 1, 0, 0, 0, 0],
  [4, 3, 3, 3, 2, 0, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

export interface SlotState {
  level: number;
  used: number;
  available: number;
}

export interface ComputedSpellSlots {
  /** Regular spell slots with available > 0, ascending by level. */
  spellSlots: SlotState[];
  /** Warlock pact slots, or null when the character has none. */
  pactMagic: SlotState | null;
}

function isWarlock(cls: DdbCharacter["classes"][number]): boolean {
  return cls.definition.name === "Warlock";
}

function isCaster(cls: DdbCharacter["classes"][number]): boolean {
  return Boolean(cls.definition.canCastSpells || cls.subclassDefinition?.canCastSpells);
}

export function computeSpellSlots(char: DdbCharacter): ComputedSpellSlots {
  const casters = char.classes.filter((c) => isCaster(c) && c.definition.spellRules);
  const regular = casters.filter((c) => !isWarlock(c));

  let table: number[] = [];
  if (regular.length === 1) {
    const cls = regular[0];
    table = cls.definition.spellRules!.levelSpellSlots[cls.level] ?? [];
  } else if (regular.length > 1) {
    const casterLevel = regular.reduce((sum, cls) => {
      const rules = cls.definition.spellRules!;
      const divisor = rules.multiClassSpellSlotDivisor || 1;
      const round = rules.multiClassSpellSlotRounding === 2 ? Math.ceil : Math.floor;
      return sum + round(cls.level / divisor);
    }, 0);
    table = MULTICLASS_SPELL_SLOTS[Math.min(casterLevel, 20)];
  }

  const usedAt = (list: Array<{ level: number; used: number }> | null | undefined, level: number) =>
    list?.find((s) => s.level === level)?.used ?? 0;

  const spellSlots: SlotState[] = [];
  table.forEach((available, i) => {
    if (available > 0) {
      spellSlots.push({ level: i + 1, used: usedAt(char.spellSlots, i + 1), available });
    }
  });

  let pactMagic: SlotState | null = null;
  const warlock = casters.find(isWarlock);
  if (warlock) {
    const row = warlock.definition.spellRules!.levelSpellSlots[warlock.level] ?? [];
    const idx = row.findIndex((n) => n > 0);
    if (idx >= 0) {
      pactMagic = { level: idx + 1, used: usedAt(char.pactMagic, idx + 1), available: row[idx] };
    }
  }

  return { spellSlots, pactMagic };
}
