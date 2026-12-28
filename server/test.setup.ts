import { afterEach, beforeAll, beforeEach } from 'bun:test';
import arena from '@/arena';
import { initAchievementSubscriber } from '@/arena/AchievementService';
import { maintenanceService } from '@/services/maintenance/MaintenanceService';
import { registerGlobals } from '@/utils/registerGlobals';
import TestUtils from '@/utils/testUtils';

beforeAll(async () => {
  registerGlobals();
  initAchievementSubscriber();
});

beforeEach(() => {
  TestUtils.resetCount();
});

afterEach(async () => {
  maintenanceService.reset();
  arena.characters = {};
  arena.games = {};
  arena.towers = {};
  TestUtils.cleanupForests();
});
