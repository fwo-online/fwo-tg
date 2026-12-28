import type { Bot } from 'grammy';
import type { ChatMember } from 'grammy/types';

export const BOT_CHAT_ID = process.env.BOT_CHATID || -1001483444452;

const ADMIN_STATUSES: ChatMember['status'][] = ['administrator', 'creator'];

export const checkUserIsChannelAdmin = async (
  bot: Pick<Bot, 'api'>,
  userID: string | number,
  chatID: string | number,
) => {
  try {
    const { status } = await bot.api.getChatMember(chatID, Number(userID));

    return ADMIN_STATUSES.includes(status);
  } catch {
    return false;
  }
};
