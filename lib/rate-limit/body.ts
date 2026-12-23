import { limits } from './config';

export class BoundedBodyError extends Error {
  constructor(readonly status: 400 | 413, message: string) {
    super(message);
  }
}

export async function boundedJson(request: Request, maxBytes: number): Promise<unknown> {
  const tooLarge = () => new BoundedBodyError(413, 'That request is too long. Try a shorter entry.');
  if (Number(request.headers.get('content-length')) > maxBytes) {
    void request.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  const reader = request.body?.getReader();
  if (!reader) throw new BoundedBodyError(400, 'That request was incomplete. Please try again.');
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
    // Postgres text can't hold U+0000 or half of an emoji, so one pasted NUL or cut-off emoji used to turn a save into a 500.
    return JSON.parse(text + decoder.decode(), (_key, value: unknown) =>
      typeof value === 'string' ? value.replace(/\u0000|\p{Surrogate}/gu, '') : value) as unknown;
  } catch (error) {
    if (error instanceof BoundedBodyError) throw error;
    throw new BoundedBodyError(400, 'That request was incomplete. Please try again.');
  } finally {
    reader.releaseLock();
  }
}

export function capMealText(value: unknown) {
  if (typeof value === 'string' && value.length > limits.mealText) {
    throw new BoundedBodyError(413, 'Keep each food description under 1,000 characters.');
  }
}

export function capFoodMatchText(value: unknown) {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    capMealText(item);
    if (item && typeof item === 'object') {
      for (const field of Object.values(item)) pending.push(field);
    }
  }
}

export function bodyErrorResponse(error: unknown) {
  return error instanceof BoundedBodyError
    ? Response.json({ error: error.message }, { status: error.status })
    : null;
}
