import { ForestEventType, ForestPhase } from '@fwo/shared';
import { pickByWeight, type Weighted } from '@/utils/pickByWeight';

const eventsByPhase: Record<ForestPhase, Weighted<ForestEventType>[]> = {
  [ForestPhase.Edge]: [
    { value: ForestEventType.Campfire, weight: 50 },
    { value: ForestEventType.FallenTree, weight: 20 },
    { value: ForestEventType.AbandonedCamp, weight: 20 },
    { value: ForestEventType.OldTrap, weight: 7 },
    { value: ForestEventType.Chest, weight: 3 },
  ],
  [ForestPhase.Wilds]: [
    { value: ForestEventType.Wolf, weight: 35 },
    { value: ForestEventType.Campfire, weight: 20 },
    { value: ForestEventType.OldTrap, weight: 12 },
    { value: ForestEventType.Chest, weight: 12 },
    { value: ForestEventType.AbandonedSword, weight: 9 },
    { value: ForestEventType.FallenTree, weight: 6 },
    { value: ForestEventType.AbandonedCamp, weight: 6 },
  ],
  [ForestPhase.Deep]: [
    { value: ForestEventType.Wolf, weight: 40 },
    { value: ForestEventType.AbandonedSword, weight: 20 },
    { value: ForestEventType.Chest, weight: 15 },
    { value: ForestEventType.OldTrap, weight: 15 },
    { value: ForestEventType.Campfire, weight: 10 },
  ],
};

export const getRandomEvent = (phase: ForestPhase): ForestEventType => {
  return pickByWeight(eventsByPhase[phase]);
};
