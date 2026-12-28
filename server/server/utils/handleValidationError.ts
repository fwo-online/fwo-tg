import { HTTPException } from 'hono/http-exception';
import * as v from 'valibot';

export const handleValidationError = (result: v.SafeParseResult<any>) => {
  if (!result.success) {
    const flattened = v.flatten(result.issues);
    const messages = [
      ...(flattened.root ?? []),
      ...Object.values(flattened.nested ?? {}).flat(),
    ].filter((msg): msg is string => Boolean(msg));
    const message =
      messages.join(', ') ||
      result.issues
        .map((issue) => issue.message)
        .filter(Boolean)
        .join(', ') ||
      'Ошибка валидации';

    throw new HTTPException(400, {
      message,
      cause: new v.ValiError(result.issues),
    });
  }
};
