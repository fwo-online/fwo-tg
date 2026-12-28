import { describe, expect, it } from 'bun:test';
import { pruneRemovedSkills } from './20261226_001_prune_removed_skills';

describe('20261226_001_prune_removed_skills', () => {
  it('removes deleted skills and refunds their spent bonuses', () => {
    const result = pruneRemovedSkills(
      {
        help: 2,
        cripplingShot: 1,
        poisonArrow: 3,
        shakeUp: 3,
        vitalStrike: 1,
        parry: 2,
      },
      {
        ricochet: 6,
        survivalInstinct: 2,
        unyielding: 1,
        desperateFury: 2,
        eagleEye: 2,
        lacerate: 1,
        huntersMark: 2,
      },
    );

    expect(result.changed).toBe(true);
    expect(result.skills).toEqual({ parry: 2 });
    expect(result.passiveSkills).toEqual({ eagleEye: 2, lacerate: 1, huntersMark: 2 });
    // help(2)=30, cripplingShot(1)=10, poisonArrow(3)=60, shakeUp(3)=60, vitalStrike(1)=10,
    // ricochet(6)=240, survivalInstinct(2)=30, unyielding(1)=10, desperateFury(2)=30
    expect(result.refund).toBe(480);
  });

  it('is idempotent once removed skills are gone', () => {
    const first = pruneRemovedSkills({ help: 1, parry: 1 }, { ricochet: 1 });
    expect(first.changed).toBe(true);
    expect(first.refund).toBe(20);

    const second = pruneRemovedSkills(first.skills, first.passiveSkills);
    expect(second.changed).toBe(false);
    expect(second.refund).toBe(0);
    expect(second.skills).toEqual({ parry: 1 });
    expect(second.passiveSkills).toEqual({});
  });

  it('caps refunds at the available cost table length', () => {
    const result = pruneRemovedSkills({ help: 99 });
    expect(result.refund).toBe(240);
    expect(result.skills).toEqual({});
  });
});
