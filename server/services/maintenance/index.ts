import { ForestEnemyPlayerHandler } from '@/arena/ForestService/events/otherPlayer';
import { ForestService } from '@/arena/ForestService/ForestService';
import GameService from '@/arena/GameService';
import { TowerService } from '@/arena/TowerService/TowerService';
import { maintenanceService } from './MaintenanceService';

export {
  DEFAULT_SETTLE_DELAY_MS,
  type ForestEvacuationResult,
  MaintenanceService,
  type MaintenanceServiceOptions,
  type MaintenanceSnapshot,
  type MaintenanceState,
  maintenanceService,
  type StartDrainResult,
} from './MaintenanceService';

let initialized = false;

export function initMaintenance(): void {
  if (initialized) {
    return;
  }
  initialized = true;

  maintenanceService.setForestPvpSessionCleaner(() => {
    ForestEnemyPlayerHandler.clearAllSessions();
  });

  const handleActivityEnd = () => {
    maintenanceService.notifyActivityChanged();
  };

  GameService.emitter.on('end', handleActivityEnd);
  ForestService.emitter.on('end', handleActivityEnd);
  TowerService.emitter.on('end', handleActivityEnd);
}
