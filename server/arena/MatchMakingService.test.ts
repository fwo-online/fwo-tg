import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import ValidationError from '@/arena/errors/ValidationError';
import matchMaking from '@/arena/MatchMakingService';
import { maintenanceService } from '@/services/maintenance/MaintenanceService';
import TestUtils from '@/utils/testUtils';

describe('MatchMakingService maintenance integration', () => {
  afterEach(() => {
    matchMaking.clearAllQueues();
    matchMaking.playerAttempts = {};
    matchMaking.allQueue.ladder.open = true;
    matchMaking.allQueue.tower.open = true;
    matchMaking.allQueue.practice.open = true;
    maintenanceService.reset();
  });

  it('rejects push during maintenance without consuming playerAttempts rate limit', async () => {
    const char = await TestUtils.createCharacter();
    maintenanceService.startDrain();

    expect(() => matchMaking.push({ id: char.id, queue: 'ladder', startTime: Date.now() })).toThrow(
      ValidationError,
    );

    expect(matchMaking.playerAttempts[char.id]).toBeUndefined();

    // After cancelDrain, player can join normally
    maintenanceService.cancelDrain();
    matchMaking.push({ id: char.id, queue: 'ladder', startTime: Date.now() });
    expect(matchMaking.allQueue.ladder.items).toHaveLength(1);
  });

  it('clearAllQueues empties all queues, stops timers, emits list once, and does not emit pull', async () => {
    const charA = await TestUtils.createCharacter();
    const charB = await TestUtils.createCharacter();

    const pullEvents: unknown[] = [];
    const listEvents: unknown[] = [];
    const onPull = (item: unknown) => pullEvents.push(item);
    const onList = (queues: unknown) => listEvents.push(queues);

    matchMaking.on('pull', onPull);
    matchMaking.on('list', onList);

    try {
      matchMaking.push({ id: charA.id, queue: 'ladder', startTime: Date.now() });
      matchMaking.push({ id: charB.id, queue: 'tower', startTime: Date.now() });
      listEvents.length = 0;

      const removed = matchMaking.clearAllQueues();

      expect(removed).toBe(2);
      expect(matchMaking.allQueue.ladder.items).toHaveLength(0);
      expect(matchMaking.allQueue.tower.items).toHaveLength(0);
      expect(matchMaking.allQueue.practice.items).toHaveLength(0);
      expect(Object.keys(matchMaking.timers)).toHaveLength(0);
      expect(Object.keys(matchMaking.searchTimeoutTimers)).toHaveLength(0);
      expect(pullEvents).toHaveLength(0);
      expect(listEvents).toHaveLength(1);
    } finally {
      matchMaking.off('pull', onPull);
      matchMaking.off('list', onList);
    }
  });

  it('tracks direct practice queue.start() inside pendingWork so drain does not mark ready early', async () => {
    const char = await TestUtils.createCharacter();
    let resolveStart!: () => void;

    const startSpy = spyOn(matchMaking.allQueue.practice, 'start').mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
    );

    try {
      const pushPromise = matchMaking.push({
        id: char.id,
        queue: 'practice',
        startTime: Date.now(),
      });

      const drainResult = maintenanceService.startDrain(12345);
      expect(drainResult.state).toBe('draining');
      expect(drainResult.snapshot.rawCounts.pendingWork).toBe(1);

      resolveStart();
      await pushPromise;

      expect(maintenanceService.getSnapshot().rawCounts.pendingWork).toBe(0);
    } finally {
      startSpy.mockRestore();
    }
  });

  it('does not start queued matches via start() when maintenance is active', async () => {
    const charA = await TestUtils.createCharacter();
    const charB = await TestUtils.createCharacter();

    matchMaking.allQueue.ladder.items.push(
      { id: charA.id, queue: 'ladder', startTime: Date.now() },
      { id: charB.id, queue: 'ladder', startTime: Date.now() },
    );
    const queueStartSpy = spyOn(matchMaking.allQueue.ladder, 'start').mockResolvedValue();

    try {
      maintenanceService.startDrain();
      await matchMaking.start('ladder');
      expect(queueStartSpy).not.toHaveBeenCalled();
    } finally {
      queueStartSpy.mockRestore();
    }
  });
});
