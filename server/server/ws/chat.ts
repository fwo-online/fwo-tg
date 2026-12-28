import { CHAT_GLOBAL_CHANNEL, type ChatAuthor, getChatRoom } from '@fwo/shared';
import { withValidationRPC } from '@/server/utils/withValidation';
import type { Server, Socket } from '@/server/ws';
import { type ChatService, chatService } from '@/services/chat/ChatService';

export const onConnection = (io: Server, socket: Socket) => {
  registerChatHandlers(io, socket, chatService);
};

export const registerChatHandlers = (io: Server, socket: Socket, service: ChatService) => {
  const { character } = socket.data;

  void socket.join(getChatRoom(CHAT_GLOBAL_CHANNEL));

  socket.on('chat:history', async (payload, callback) => {
    await withValidationRPC(async () => {
      const history = await service.history(payload);
      return callback(history);
    }, callback);
  });

  socket.on('chat:send', async (payload, callback) => {
    await withValidationRPC(async () => {
      const author: ChatAuthor = { id: character.id, nick: character.nickname };
      if (character.clan?.name) {
        author.clan = character.clan.name;
      }

      const message = await service.send({
        channel: payload.channel,
        text: payload.text,
        author,
        rateLimitKey: character.owner,
      });

      io.to(getChatRoom(message.channel)).emit('chat:new', message);
      return callback({ message });
    }, callback);
  });
};
