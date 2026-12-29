import { describe, expect, it } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import { id, pruneDetachedBranchSkills } from './20261228_002_prune_detached_branch_skills';

describe('20261228_002_prune_detached_branch_skills', () => {
  it('exports matching migration id', () => {
    expect(id).toBe('20261228_002_prune_detached_branch_skills');
  });

  it('removes huntersMark and disarm from scout archer and refunds spent bonuses', () => {
    const result = pruneDetachedBranchSkills({
      prof: CharacterClass.Archer,
      branches: ['scout'],
      skills: { dodge: 2, step: 1, disarm: 2 },
      passiveSkills: { fieldMedic: 1, huntersMark: 3, eagleEye: 2 },
    });

    expect(result.changed).toBe(true);
    expect(result.skills).toEqual({ dodge: 2, step: 1 });
    expect(result.passiveSkills).toEqual({ fieldMedic: 1, eagleEye: 2 });
    // disarm(2) = 10 + 20 = 30, huntersMark(3) = 10 + 20 + 30 = 60
    expect(result.refund).toBe(90);
  });

  it('keeps huntersMark for archer with marksman branch (including dual-branch scout + marksman)', () => {
    const singleBranch = pruneDetachedBranchSkills({
      prof: CharacterClass.Archer,
      branches: ['marksman'],
      skills: { aimedShot: 2 },
      passiveSkills: { huntersMark: 2 },
    });

    expect(singleBranch.changed).toBe(false);
    expect(singleBranch.refund).toBe(0);
    expect(singleBranch.passiveSkills).toEqual({ huntersMark: 2 });

    const dualBranch = pruneDetachedBranchSkills({
      prof: CharacterClass.Archer,
      branches: ['scout', 'marksman'],
      skills: { dodge: 1, disarm: 1 },
      passiveSkills: { fieldMedic: 1, huntersMark: 3 },
    });

    expect(dualBranch.changed).toBe(true);
    expect(dualBranch.skills).toEqual({ dodge: 1 });
    expect(dualBranch.passiveSkills).toEqual({ fieldMedic: 1, huntersMark: 3 });
    expect(dualBranch.refund).toBe(10);
  });

  it('keeps disarm for duelist warrior and removes it for non-duelist warrior', () => {
    const duelist = pruneDetachedBranchSkills({
      prof: CharacterClass.Warrior,
      branches: ['duelist'],
      skills: { parry: 2, disarm: 4 },
      passiveSkills: {},
    });

    expect(duelist.changed).toBe(false);
    expect(duelist.refund).toBe(0);
    expect(duelist.skills).toEqual({ parry: 2, disarm: 4 });

    const guardian = pruneDetachedBranchSkills({
      prof: CharacterClass.Warrior,
      branches: ['guardian'],
      skills: { shieldBlock: 2, disarm: 3 },
      passiveSkills: {},
    });

    expect(guardian.changed).toBe(true);
    expect(guardian.skills).toEqual({ shieldBlock: 2 });
    // disarm(3) = 10 + 20 + 30 = 60
    expect(guardian.refund).toBe(60);
  });

  it('removes detached abilities when character has no selected branches and handles null/invalid levels', () => {
    const result = pruneDetachedBranchSkills({
      prof: CharacterClass.Archer,
      branches: [],
      skills: { disarm: 0 },
      passiveSkills: { huntersMark: 99 },
    });

    expect(result.changed).toBe(true);
    expect(result.skills).toEqual({});
    expect(result.passiveSkills).toEqual({});
    // disarm(0) = 0, huntersMark capped at 3 levels = 60
    expect(result.refund).toBe(60);
  });

  it('is idempotent after cleanup', () => {
    const first = pruneDetachedBranchSkills({
      prof: CharacterClass.Archer,
      branches: ['barrage'],
      skills: { fireArrow: 1 },
      passiveSkills: { huntersMark: 2, momentum: 1 },
    });

    expect(first.changed).toBe(true);
    expect(first.refund).toBe(30);

    const second = pruneDetachedBranchSkills({
      prof: CharacterClass.Archer,
      branches: ['barrage'],
      skills: first.skills,
      passiveSkills: first.passiveSkills,
    });

    expect(second.changed).toBe(false);
    expect(second.refund).toBe(0);
    expect(second.skills).toEqual({ fireArrow: 1 });
    expect(second.passiveSkills).toEqual({ momentum: 1 });
  });
});
