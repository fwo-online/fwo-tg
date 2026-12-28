import { HTTPException } from 'hono/http-exception';
import * as v from 'valibot';

export const handleValidationError = (result: v.SafeParseResult<any>) => {
  if (!result.success) {
    const message = result.issues.map((issue) => issue.message).join(', ') || 'Ошибка валидации';

    throw new HTTPException(400, {
      message,
      cause: new v.ValiError(result.issues),
    });
  }
};
