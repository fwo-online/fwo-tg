import { CharacterService } from '@/arena/CharacterService';
import { checkActiveConnection } from '@/server/utils/activeConnectons';
import { validateToken } from '@/server/utils/validateToken';
import type { Server, Socket } from '@/server/ws';

export const middleware = async (io: Server, socket: Socket, next: (err?: Error) => void) => {
  const [type, value] = socket.handshake.auth.authorization?.split(' ') ?? [];

  try {
    const user = validateToken(type, value);
    if (!user) {
      return next(new Error('User not found'));
    }

    if (!checkActiveConnection(io, socket, user)) {
      return next(new Error('No multiple connections'));
    }

    const character = await CharacterService.getCharacter(user.id.toString());
    if (!character) {
      return next(new Error('Character not found'));
    }

    socket.data.character = character;
    next();
  } catch (e) {
    if (!(e instanceof Error)) {
      console.error(e);
    }
    return next(e instanceof Error ? e : new Error('Unexpected auth error'));
  }
};

export const onConnection = (_io: Server, socket: Socket) => {
  const { character } = socket.data;

  // character.resources.addResources({ exp: 1000000 });

  socket.on('character', async (callback) => {
    callback(character.toObject());
  });
};
