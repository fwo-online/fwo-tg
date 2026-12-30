import { describe, expect, it } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import {
  getStarterMagicsByProf,
  grantStarterMagics,
  id,
} from './20261230_001_grant_starter_magics';

describe('20261230_001_grant_starter_magics', () => {
  it('exports matching migration id', () => {
    expect(id).toBe('20261230_001_grant_starter_magics');
  });

  it('exposes starter magics only for mage and priest', () => {
    const starterByProf = getStarterMagicsByProf();

    expect(starterByProf.m).toEqual({ magicSpark: 1 });
    expect(starterByProf.p).toEqual({ holySpark: 1 });
    expect(starterByProf.w).toBeUndefined();
    expect(starterByProf.l).toBeUndefined();
  });

  it('grants magicSpark to mage preserving learned spells', () => {
    const result = grantStarterMagics(CharacterClass.Mage, {
      magicArrow: 2,
      frostTouch: 1,
    });

    expect(result.changed).toBe(true);
    expect(result.magics).toEqual({
      magicArrow: 2,
      frostTouch: 1,
      magicSpark: 1,
    });
  });

  it('grants holySpark to priest with null or missing magics', () => {
    const fromNull = grantStarterMagics(CharacterClass.Priest, null);
    expect(fromNull.changed).toBe(true);
    expect(fromNull.magics).toEqual({ holySpark: 1 });

    const fromMissing = grantStarterMagics(CharacterClass.Priest, undefined);
    expect(fromMissing.changed).toBe(true);
    expect(fromMissing.magics).toEqual({ holySpark: 1 });
  });

  it('repairs null starter spell value while preserving other learned spells', () => {
    const result = grantStarterMagics(CharacterClass.Mage, {
      magicSpark: null,
      magicArrow: 2,
    });

    expect(result.changed).toBe(true);
    expect(result.magics).toEqual({ magicSpark: 1, magicArrow: 2 });
  });

  it('does not overwrite existing starter spell ranks', () => {
    const result = grantStarterMagics(CharacterClass.Mage, {
      magicSpark: 3,
      fireBall: 1,
    });

    expect(result.changed).toBe(false);
    expect(result.magics).toEqual({ magicSpark: 3, fireBall: 1 });
  });

  it('is idempotent on repeated runs', () => {
    const first = grantStarterMagics(CharacterClass.Mage, { magicArrow: 1 });
    expect(first.changed).toBe(true);

    const second = grantStarterMagics(CharacterClass.Mage, first.magics);
    expect(second.changed).toBe(false);
    expect(second.magics).toEqual({ magicArrow: 1, magicSpark: 1 });
  });

  it('leaves non-magic classes untouched', () => {
    const warrior = grantStarterMagics(CharacterClass.Warrior, {});
    expect(warrior.changed).toBe(false);
    expect(warrior.magics).toEqual({});

    const archer = grantStarterMagics(CharacterClass.Archer, { magicArrow: 2 });
    expect(archer.changed).toBe(false);
    expect(archer.magics).toEqual({ magicArrow: 2 });
  });
});
