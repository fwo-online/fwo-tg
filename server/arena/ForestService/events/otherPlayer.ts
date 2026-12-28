import {
  FOREST_HIGH_LVL_THRESHOLD,
  FOREST_PVP_MAX_LVL_DIFF,
  ForestEventAction,
  type ForestEventResult,
  ForestEventType,
  ForestState,
} from '@fwo/shared';
import { isNotNil, shuffle } from 'es-toolkit';
import arena from '@/arena';
import ValidationError from '@/arena/errors/ValidationError';
import type { ForestService } from '@/arena/ForestService/ForestService';
import { createForestGame } from '@/helpers/gameHelper';
import { maintenanceService } from '@/services/maintenance/MaintenanceService';
import type { ForestEventHandler } from './getEventHandler';

type PvPSession = {
  id: string;
  forestA: ForestService;
  forestB: ForestService;
  actionA?: ForestEventAction;
  actionB?: ForestEventAction;
  resolved: boolean;
  onEndA: () => void;
  onEndB: () => void;
};

const ATTACK_READY_RESULT: ForestEventResult = {
  success: true,
  resolved: true,
  message: 'Ты решаешь напасть на игрока! Игрок готов принять бой!',
};

const BATTLE_FAILED_RESULT: ForestEventResult = {
  success: false,
  resolved: true,
  message: 'Бой не состоялся. Другой игрок скрылся в чаще леса',
};

const ESCAPED_FROM_ATTACK_RESULT: ForestEventResult = {
  success: true,
  resolved: true,
  message: 'Ты решаешь пройти мимо. Игрок пытался атаковать тебя, но ты смог скрыться в чаще леса!',
};

const FAILED_TO_CATCH_RESULT: ForestEventResult = {
  success: false,
  resolved: true,
  message: 'Ты решаешь напасть на игрока! Игрок пытается сбежать! У тебя не получилось его догнать',
};

const BOTH_PASSED_RESULT: ForestEventResult = {
  success: true,
  resolved: true,
  message: 'Ты решаешь пройти мимо. Каждый идёт своей дорогой',
};

const ENEMY_DISAPPEARED_RESULT: ForestEventResult = {
  success: false,
  resolved: true,
  message: 'Другой игрок скрылся в чаще леса',
};

export class ForestEnemyPlayerHandler {
  static sessions = new Map<string, PvPSession>();
  static forestToSession = new Map<string, PvPSession>();

  static {
    setInterval(() => {
      this.matchPlayers();
    }, 25000);
  }

  static matchPlayers() {
    if (maintenanceService.isMaintenanceActive()) {
      return;
    }

    const forests = shuffle(
      Object.values(arena.forests)
        .filter(isNotNil)
        .filter((forest) => forest.forest.state === ForestState.Waiting)
        .filter((forest) => !forest.isPaused)
        .filter((forest) => !this.forestToSession.has(forest.id)),
    );
    const used = new Set<string>();

    for (let i = 0; i < forests.length; i++) {
      if (used.has(forests[i].id)) {
        continue;
      }

      for (let j = i + 1; j < forests.length; j++) {
        if (used.has(forests[j].id)) {
          continue;
        }

        const lvlDiff = Math.abs(forests[i].player.lvl - forests[j].player.lvl);
        const isHighLvlA = forests[i].player.lvl >= FOREST_HIGH_LVL_THRESHOLD;
        const isHighLvlB = forests[j].player.lvl >= FOREST_HIGH_LVL_THRESHOLD;
        const sameTier = isHighLvlA === isHighLvlB;

        if (sameTier && lvlDiff <= FOREST_PVP_MAX_LVL_DIFF) {
          this.startEvents([forests[i], forests[j]]);

          used.add(forests[i].id);
          used.add(forests[j].id);

          break;
        }
      }
    }
  }

  static startEvents([forestA, forestB]: [ForestService, ForestService]) {
    if (this.forestToSession.has(forestA.id) || this.forestToSession.has(forestB.id)) {
      return;
    }

    const sessionId = crypto.randomUUID();

    const session: PvPSession = {
      id: sessionId,
      forestA,
      forestB,
      resolved: false,
      onEndA: () => this.cancelSession(session, forestA),
      onEndB: () => this.cancelSession(session, forestB),
    };

    this.sessions.set(sessionId, session);
    this.forestToSession.set(forestA.id, session);
    this.forestToSession.set(forestB.id, session);

    forestA.once('end', session.onEndA);
    forestB.once('end', session.onEndB);

    forestA.pauseForest();
    forestB.pauseForest();

    forestA.createEvent(ForestEventType.OtherPlayer);
    forestB.createEvent(ForestEventType.OtherPlayer);
  }

  static async startGame(session: PvPSession, initiator: ForestService) {
    if (session.resolved) {
      return false;
    }
    session.resolved = true;
    this.cleanupSession(session);

    const partner = session.forestA.id === initiator.id ? session.forestB : session.forestA;

    if (
      session.forestA.forest.state === ForestState.Finished ||
      session.forestB.forest.state === ForestState.Finished
    ) {
      partner.resolveExternalEvent(BATTLE_FAILED_RESULT);
      initiator.unpauseForest();
      return false;
    }

    let game: Awaited<ReturnType<typeof createForestGame>>;
    try {
      game = await createForestGame(session.forestA.player, session.forestB.player);
    } catch (e) {
      console.error('ForestEnemyPlayerHandler::createForestGame error', e);
    }

    if (!game) {
      console.error('ForestEnemyPlayerHandler::game not created');

      partner.resolveExternalEvent(BATTLE_FAILED_RESULT);
      initiator.unpauseForest();
      return false;
    }

    const rewardForA = {
      gold: session.forestB.player.stats.collect.gold,
      components: { ...session.forestB.player.stats.collect.components },
    };
    const rewardForB = {
      gold: session.forestA.player.stats.collect.gold,
      components: { ...session.forestA.player.stats.collect.components },
    };

    await Promise.all([
      session.forestA.startBattle(game, rewardForA),
      session.forestB.startBattle(game, rewardForB),
    ]);

    partner.resolveExternalEvent(ATTACK_READY_RESULT);
    return true;
  }

  static endSession(
    session: PvPSession,
    initiator: ForestService,
    partnerResult: ForestEventResult,
  ) {
    if (session.resolved) {
      return;
    }
    session.resolved = true;
    this.cleanupSession(session);

    const partner = session.forestA.id === initiator.id ? session.forestB : session.forestA;
    partner.resolveExternalEvent(partnerResult);
    initiator.unpauseForest();
  }

  static cancelSession(session: PvPSession, endedForest: ForestService) {
    if (session.resolved) {
      return;
    }
    session.resolved = true;
    this.cleanupSession(session);

    const partner = session.forestA.id === endedForest.id ? session.forestB : session.forestA;
    partner.resolveExternalEvent(ENEMY_DISAPPEARED_RESULT);
  }

  static cleanupSession(session: PvPSession) {
    session.forestA.off('end', session.onEndA);
    session.forestB.off('end', session.onEndB);
    this.sessions.delete(session.id);
    this.forestToSession.delete(session.forestA.id);
    this.forestToSession.delete(session.forestB.id);
  }

  static clearAllSessions() {
    for (const session of Array.from(this.sessions.values())) {
      session.resolved = true;
      this.cleanupSession(session);
    }
  }
}

export const handleOtherPlayerEvent: ForestEventHandler = async (action, forest) => {
  const session = ForestEnemyPlayerHandler.forestToSession.get(forest.id);
  console.debug(
    `Forest debug:: ${forest.id} handling other player event action ${action}, session: ${session?.id}`,
  );
  if (!session) {
    forest.unpauseForest();
    return ENEMY_DISAPPEARED_RESULT;
  }

  const isA = session.forestA.id === forest.id;
  const ownAction = isA ? session.actionA : session.actionB;
  const enemyAction = isA ? session.actionB : session.actionA;

  console.debug(
    `Forest debug:: ${forest.id} action ${ownAction} enemy action ${enemyAction}, session: ${session.id}`,
  );

  if (ownAction) {
    return {
      success: false,
      resolved: false,
      message: 'Ты уже сделал свой выбор, жди решения другого игрока',
    };
  }

  if (isA) {
    session.actionA = action;
  } else {
    session.actionB = action;
  }

  if (enemyAction === ForestEventAction.Attack) {
    if (action === ForestEventAction.Attack) {
      const started = await ForestEnemyPlayerHandler.startGame(session, forest);
      if (!started) {
        return BATTLE_FAILED_RESULT;
      }

      return ATTACK_READY_RESULT;
    }

    if (action === ForestEventAction.PassBy) {
      ForestEnemyPlayerHandler.endSession(session, forest, FAILED_TO_CATCH_RESULT);
      return ESCAPED_FROM_ATTACK_RESULT;
    }
  }

  if (enemyAction === ForestEventAction.PassBy) {
    if (action === ForestEventAction.Attack) {
      ForestEnemyPlayerHandler.endSession(session, forest, ESCAPED_FROM_ATTACK_RESULT);
      return FAILED_TO_CATCH_RESULT;
    }

    if (action === ForestEventAction.PassBy) {
      ForestEnemyPlayerHandler.endSession(session, forest, BOTH_PASSED_RESULT);
      return BOTH_PASSED_RESULT;
    }
  }

  if (action === ForestEventAction.Attack) {
    return {
      success: true,
      resolved: false,
      message: 'Ты решаешь напасть на игрока! Игрок всё ещё оценивает ситуацию...',
    };
  }

  if (action === ForestEventAction.PassBy) {
    return {
      success: true,
      resolved: false,
      message: 'Ты решаешь пройти мимо. Игрок всё ещё оценивает ситуацию...',
    };
  }

  console.warn(
    `Forest warn:: unknown action ${action}, enemy action ${enemyAction}, session: ${session.id}`,
  );
  throw new ValidationError(`Неизвестное действие ${action}`);
};
