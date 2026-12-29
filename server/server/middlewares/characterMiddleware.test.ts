import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import type { User } from '@tma.js/init-data-node';
import { Hono } from 'hono';
import { CharacterService } from '@/arena/CharacterService';
import { type CharacterEnv, characterMiddleware } from './characterMiddleware';

function createApp() {
  const app = new Hono<CharacterEnv>();

  app.use(async (c, next) => {
    c.set('user', { id: 1 } as unknown as User);
    await next();
  });
  app.use(characterMiddleware);
  app.get('/', (c) => c.text('ok'));

  return app;
}

describe('characterMiddleware', () => {
  afterEach(() => {
    mock.restore();
  });

  it('continues the request when character is loaded', async () => {
    const character = { id: 'char-1' } as unknown as CharacterService;
    const getCharacterSpy = spyOn(CharacterService, 'getCharacter').mockResolvedValue(character);

    const res = await createApp().request('/');

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    expect(getCharacterSpy).toHaveBeenCalledWith('1');
  });

  it('returns 404 when user has no active character', async () => {
    spyOn(CharacterService, 'getCharacter').mockRejectedValue(new Error('Персонаж не найден'));

    const res = await createApp().request('/');

    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Персонаж не найден');
  });

  it('returns 500 for unexpected errors', async () => {
    spyOn(CharacterService, 'getCharacter').mockRejectedValue(new Error('DB connection failed'));

    const res = await createApp().request('/');

    expect(res.status).toBe(500);
    expect(await res.text()).toContain('Не удалось загрузить персонажа');
  });
});
