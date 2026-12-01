import { characterAttributesSchema, createCharacterSchema } from '@fwo/shared';
import { vValidator } from '@hono/valibot-validator';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import * as v from 'valibot';
import { CharacterService } from '@/arena/CharacterService';
import { profsData } from '@/data/profs';
import { resetMassMessageOptedOutCache } from '@/helpers/massMessageHelper';
import { handleValidationError } from '@/server/utils/handleValidationError';
import { withValidation } from '@/server/utils/withValidation';
import { normalizeToArray } from '@/utils/array';
import { characterMiddleware, userMiddleware } from './middlewares';

export const character = new Hono()
  .use(userMiddleware)
  .post('/', vValidator('json', createCharacterSchema, handleValidationError), async (c) => {
    const createCharacterDto = await c.req.valid('json');
    const user = c.get('user');
    const { id } = await withValidation(
      CharacterService.createCharacter({
        owner: user.id.toString(),
        nickname: createCharacterDto.name,
        prof: createCharacterDto.class,
        harks: profsData[createCharacterDto.class].hark,
        magics: profsData[createCharacterDto.class].mag ?? {},
        sex: 'm',
      }),
    );

    const character = await CharacterService.getCharacterById(id);
    return c.json(character.toObject(), 200);
  })
  .get('/my', async (c) => {
    const user = c.get('user');
    const characters = await CharacterService.getAllCharacters(user.id.toString());
    return c.json(
      characters.map((char) => char.toObject()),
      200,
    );
  })
  .patch('/:id/activate', async (c) => {
    const user = c.get('user');
    const charId = c.req.param('id');

    const character = await CharacterService.getCharacterById(charId);
    if (character.owner !== user.id.toString()) {
      throw new HTTPException(403, { message: 'Not your character' });
    }

    await character.activate();
    return c.json(character.toObject(), 200);
  })
  .use(characterMiddleware)
  .get('/', async (c) => {
    const character = c.get('character');

    return c.json(character.toObject(), 200);
  })
  .delete('/', async (c) => {
    const character = c.get('character');
    await withValidation(character.remove());

    return c.json({}, 200);
  })
  .patch(
    '/attributes',
    vValidator('json', characterAttributesSchema, handleValidationError),
    async (c) => {
      const character = c.get('character');
      const attributes = c.req.valid('json');

      await withValidation(character.attributes.increaseAttributes(attributes));

      return c.json(character.toObject(), 200);
    },
  )
  .get(
    '/dynamic-attributes',
    vValidator('query', characterAttributesSchema, handleValidationError),
    async (c) => {
      const character = c.get('character');
      const attributes = c.req.valid('query');
      const dynamicAttributes = character.attributes.getDynamicAttributes(attributes);

      return c.json(dynamicAttributes, 200);
    },
  )
  .patch(
    '/notification-settings',
    vValidator(
      'json',
      v.object({
        gameStart: v.optional(v.boolean()),
        gameEnd: v.optional(v.boolean()),
        afkWarning: v.optional(v.boolean()),
        dailyRewards: v.optional(v.boolean()),
        levelUp: v.optional(v.boolean()),
        massMessages: v.optional(v.boolean()),
      }),
      handleValidationError,
    ),
    async (c) => {
      const character = c.get('character');
      const settings = c.req.valid('json');

      character.charObj.notificationSettings = {
        ...character.charObj.notificationSettings,
        ...settings,
      };

      await withValidation(character.saveToDb());
      resetMassMessageOptedOutCache();

      return c.json(character.toObject(), 200);
    },
  )
  .get(
    '/list',
    vValidator(
      'query',
      v.object({ ids: v.union([v.array(v.string()), v.string()]) }),
      handleValidationError,
    ),
    async (c) => {
      const { ids } = c.req.valid('query');

      const characters = await withValidation(
        Promise.all(
          normalizeToArray(ids).map(async (id) => {
            const character = await CharacterService.getCharacterById(id);
            return character.toPublicObject();
          }),
        ),
      );

      return c.json(characters, 200);
    },
  );
