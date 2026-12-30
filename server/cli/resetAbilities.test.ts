import { describe, expect, it } from 'bun:test';
import {
  buildResetAbilitiesPipeline,
  getStarterMagicsByProf,
  getStarterMagicsSetExpression,
} from './resetAbilities';

describe('resetAbilities', () => {
  it('derives starter magics from profsData only for mage and priest', () => {
    const starterByProf = getStarterMagicsByProf();

    expect(starterByProf.m).toEqual({ magicSpark: 1 });
    expect(starterByProf.p).toEqual({ holySpark: 1 });
    expect(starterByProf.w).toBeUndefined();
    expect(starterByProf.l).toBeUndefined();
    expect(Object.keys(starterByProf).sort()).toEqual(['m', 'p']);
  });

  it('returns an empty document when no class has starter magics', () => {
    expect(getStarterMagicsSetExpression({})).toEqual({});
  });

  it('builds $switch expression matching class starter magics', () => {
    const expression = getStarterMagicsSetExpression();
    if (!('$switch' in expression)) {
      throw new Error('Expected $switch expression');
    }

    expect(expression.$switch.branches).toHaveLength(2);

    const mageBranch = expression.$switch.branches.find((branch) => branch.case.$eq[1] === 'm');
    expect(mageBranch?.case.$eq).toEqual(['$prof', 'm']);
    expect(mageBranch?.then).toEqual({ magicSpark: 1 });

    const priestBranch = expression.$switch.branches.find((branch) => branch.case.$eq[1] === 'p');
    expect(priestBranch?.case.$eq).toEqual(['$prof', 'p']);
    expect(priestBranch?.then).toEqual({ holySpark: 1 });

    expect(expression.$switch.default).toEqual({});
  });

  it('builds reset pipeline with starter magics and unchanged ability resets', () => {
    const pipeline = buildResetAbilitiesPipeline();

    expect(pipeline).toHaveLength(1);
    const set = pipeline[0].$set;
    expect(set.magics).toEqual(getStarterMagicsSetExpression());
    expect(set.skills).toEqual({});
    expect(set.passiveSkills).toEqual({});
    expect(set.bonus).toEqual({
      $floor: { $add: [{ $divide: ['$exp', 100] }, 0.5] },
    });
  });
});
