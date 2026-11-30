import { describe, expect, it } from 'bun:test';
import { attack } from '@/arena/actions';
import { effectService } from '@/arena/EffectService';
import TestUtils from '@/utils/testUtils';

describe('EffectService.rawHeal', () => {
  it('caps the heal without dispatching onBeforeHealDeal, while heal() still does', async () => {
    const game = await TestUtils.createGame([{}, {}]);
    const [initiator, target] = game.players.players;

    for (const player of [initiator, target]) {
      player.affects.filterAffects(() => false);
    }

    let hookCalls = 0;
    initiator.affects.addEffect({
      action: attack.name,
      initiator,
      onBeforeHealDeal() {
        hookCalls++;
      },
    });

    target.stats.set('base.hp', 100);
    target.stats.set('hp', 50);

    const action = attack.cloneAction();
    action.actionType = 'heal';

    const rawCtx = action.createContext(initiator, target, game);
    rawCtx.status.effect = 80;
    expect(effectService.rawHeal(rawCtx)).toBe(50);
    expect(target.stats.val('hp')).toBe(100);
    expect(hookCalls).toBe(0);

    target.stats.set('hp', 50);
    const healCtx = action.createContext(initiator, target, game);
    healCtx.status.effect = 80;
    expect(effectService.heal(healCtx, action)).toBe(50);
    expect(target.stats.val('hp')).toBe(100);
    expect(hookCalls).toBe(1);
  });

  it('never heals above max HP or for a nonpositive effect', async () => {
    const game = await TestUtils.createGame([{}, {}]);
    const [initiator, target] = game.players.players;

    target.stats.set('base.hp', 100);
    target.stats.set('hp', 95);

    const action = attack.cloneAction();
    action.actionType = 'heal';

    const cappedCtx = action.createContext(initiator, target, game);
    cappedCtx.status.effect = 20;
    expect(effectService.rawHeal(cappedCtx)).toBe(5);
    expect(target.stats.val('hp')).toBe(100);

    target.stats.set('hp', 20);
    const negativeCtx = action.createContext(initiator, target, game);
    negativeCtx.status.effect = -5;
    expect(effectService.rawHeal(negativeCtx)).toBe(0);
    expect(target.stats.val('hp')).toBe(20);
  });
});
