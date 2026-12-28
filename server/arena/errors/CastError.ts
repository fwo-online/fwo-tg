import type { BaseActionContext } from '../Constuructors/BaseActionContext';
import type { BreaksMessage, SuccessArgs } from '../Constuructors/types';

export default class CastError extends Error {
  /** Internal receiver-check marker; never exposed through FailArgs. */
  prevented = false;
  preventedBy?: BaseActionContext;

  constructor(public reason: BreaksMessage | SuccessArgs | SuccessArgs[]) {
    super();
  }
}

export const isCastError = (e: unknown) => e instanceof CastError;
