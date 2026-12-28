import { Bot } from 'grammy';

export const bot = new Bot(process.env.BOT_TOKEN ?? (process.env.NODE_ENV === 'test' ? 'test' : ''), {
  client: { environment: process.env.NODE_ENV === 'development' ? 'test' : 'prod' },
});

bot.catch((e) => console.error(e));
