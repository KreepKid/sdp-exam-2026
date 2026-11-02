export class ActionError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    Object.assign(this, { code, status });
  }
}

export function publicError(error) {
  if (error instanceof ActionError) return { code: error.code, message: error.message };
  if (error?.name === 'ZodError') return { code: 'invalid_request', message: 'Invalid request fields.' };
  return { code: 'unavailable', message: 'The operation could not be completed. Check service health.' };
}

export function toWire(value) {
  return JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item));
}
