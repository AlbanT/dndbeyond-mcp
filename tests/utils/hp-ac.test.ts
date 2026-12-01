import { describe, it, expect } from "vitest";
import { calculateAc, calculateMaxHp } from "../../src/utils/character-calculations.js";
import type { DdbCharacter, DdbModifier } from "../../src/types/character.js";

// Payload shapes below are taken from real DDB characters.

function character(opts: {
  stats: number[]; // STR..CHA
  classes?: Array<[string, number]>;
  modifiers?: Partial<DdbModifier>[];
  items?: Array<Record<string, unknown>>;
  baseHitPoints?: number;
}): DdbCharacter {
  return {
    stats: opts.stats.map((value, i) => ({ id: i + 1, value })),
    bonusStats: [],
    overrideStats: [],
    classes: (opts.classes ?? [["Fighter", 1]]).map(([name, level], i) => ({
      id: i + 1,
      definition: { id: i + 1, name },
      subclassDefinition: null,
      level,
      isStartingClass: i === 0,
      classFeatures: [],
    })),
    modifiers: { race: (opts.modifiers ?? []) as DdbModifier[], class: [], background: [], item: [], feat: [] },
    inventory: (opts.items ?? []).map((definition, i) => ({ id: i, equipped: true, quantity: 1, definition })),
    baseHitPoints: opts.baseHitPoints ?? 10,
    bonusHitPoints: null,
    overrideHitPoints: null,
  } as unknown as DdbCharacter;
}

const setUnarmored = (value: number | null, statId: number | null = null) =>
  ({ type: "set", subType: "unarmored-armor-class", value, statId }) as Partial<DdbModifier>;

describe("calculateMaxHp", () => {
  it("adds the CON modifier once per level on top of the hit dice rolls", () => {
    // Druid 5, CON 12: rolls 8 + 4 x 5 = 28, plus 5 x +1
    const char = character({ stats: [14, 13, 12, 11, 18, 10], classes: [["Druid", 5]], baseHitPoints: 28 });
    expect(calculateMaxHp(char)).toBe(33);
  });

  it("adds hit-points-per-level bonuses (Dwarven Toughness, Tough)", () => {
    // Barbarian 3, CON 15 (+2), Dwarven Toughness +1 per level
    const char = character({
      stats: [15, 13, 15, 8, 12, 8],
      classes: [["Barbarian", 3]],
      baseHitPoints: 26,
      modifiers: [{ type: "bonus", subType: "hit-points-per-level", value: 1 }],
    });
    expect(calculateMaxHp(char)).toBe(26 + 3 * 3);
  });

  it("uses the manual override as is", () => {
    const char = { ...character({ stats: [10, 10, 16, 10, 10, 10] }), overrideHitPoints: 50 } as DdbCharacter;
    expect(calculateMaxHp(char)).toBe(50);
  });
});

describe("calculateAc", () => {
  it("recognises medium armor and a shield whose type DDB left empty", () => {
    // Scale Mail { type: "", armorTypeId: 2 } + Shield, DEX 14 (+2 cap)
    const char = character({
      stats: [10, 14, 10, 10, 10, 10],
      items: [
        { name: "Scale Mail", type: "", filterType: "Armor", armorTypeId: 2, armorClass: 14 },
        { name: "Shield", type: "", filterType: "Armor", armorTypeId: 4, armorClass: 2 },
      ],
    });
    expect(calculateAc(char)).toBe(18);
  });

  it("applies natural armor that adds DEX (Lizardfolk 13 + DEX)", () => {
    const char = character({ stats: [10, 14, 10, 10, 10, 10], modifiers: [setUnarmored(3)] });
    expect(calculateAc(char)).toBe(15);
  });

  it("applies natural armor that ignores DEX (Tortle 17)", () => {
    const char = character({
      stats: [14, 12, 13, 10, 15, 8],
      modifiers: [
        setUnarmored(7),
        { type: "ignore", subType: "unarmored-dex-ac-bonus", value: null },
      ],
      items: [{ name: "Shield", type: "Shield", filterType: "Armor", armorTypeId: 4, armorClass: 2 }],
    });
    expect(calculateAc(char)).toBe(19);
  });

  it("reads Unarmored Defense from the modifier's stat (Barbarian CON, Monk WIS)", () => {
    const barbarian = character({ stats: [15, 14, 16, 8, 10, 14], classes: [["Barbarian", 2]], modifiers: [setUnarmored(null, 3)] });
    const monk = character({ stats: [12, 14, 8, 13, 16, 15], classes: [["Monk", 2]], modifiers: [setUnarmored(null, 5)] });
    expect(calculateAc(barbarian)).toBe(10 + 2 + 3);
    expect(calculateAc(monk)).toBe(10 + 2 + 3);
  });

  it("ignores unarmored modifiers while wearing armor", () => {
    const char = character({
      stats: [10, 14, 16, 10, 10, 10],
      modifiers: [setUnarmored(null, 3)],
      items: [{ name: "Leather", type: "Light Armor", filterType: "Armor", armorTypeId: 1, armorClass: 11 }],
    });
    expect(calculateAc(char)).toBe(13);
  });
});
