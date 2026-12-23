import { Prisma } from '@prisma/client';
import { rateIdentity } from '@/lib/rate-limit/identity';

/** The favorite or custom food is already gone, or was never this person's. Answered as 404, not as a server error. */
export class SavedFoodNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SavedFoodNotFoundError';
  }
}

/** No guest or account session: it expired, was revoked, or its data was deleted. Answered as 401 so apps re-bootstrap. */
export class NoCurrentUserError extends Error {
  constructor() {
    super('No user found. Complete onboarding first.');
    this.name = 'NoCurrentUserError';
  }
}

export function sessionEndedResponse(error: unknown) {
  return error instanceof NoCurrentUserError
    ? Response.json({ error: 'Your session ended. Reopen the app to keep logging.', code: 'SESSION_REQUIRED' }, { status: 401 })
    : null;
}

type SaveKind = 'meal' | 'favorite' | 'profile';

type EnvLike = Partial<Record<'DATABASE_URL' | 'DATABASE_URL_UNPOOLED' | 'VERCEL', string>>;

type LogDetails = Record<string, unknown>;

export function createPersistenceTraceId(prefix = 'persist') {
  const normalizedPrefix = prefix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'persist';
  const randomId = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${normalizedPrefix}-${randomId}`;
}

function redactConnectionUrl(connectionUrl: string | undefined) {
  if (!connectionUrl) {
    return {
      provider: 'unknown',
      host: null,
      database: null,
      pooled: false,
    };
  }

  if (connectionUrl.startsWith('file:')) {
    return {
      provider: 'sqlite',
      host: 'local-file',
      database: connectionUrl.replace(/^file:/, ''),
      pooled: false,
    };
  }

  try {
    const parsed = new URL(connectionUrl);
    return {
      provider: parsed.protocol.replace(':', '') || 'unknown',
      host: parsed.hostname || null,
      database: parsed.pathname.replace(/^\//, '') || null,
      pooled: parsed.searchParams.has('pgbouncer') || parsed.hostname.includes('pooler') || parsed.hostname.includes('-pooler'),
    };
  } catch {
    return {
      provider: 'unknown',
      host: 'unparseable',
      database: null,
      pooled: false,
    };
  }
}

export function getDatabaseDebugInfo(env: EnvLike = process.env as EnvLike) {
  const runtimeUrl = env.DATABASE_URL?.trim();
  const directUrl = env.DATABASE_URL_UNPOOLED?.trim();

  return {
    runtime: env.VERCEL === '1' ? 'vercel' : 'local',
    runtimeConnection: redactConnectionUrl(runtimeUrl),
    directConnection: redactConnectionUrl(directUrl),
  };
}

export function getPersistenceErrorMessage(kind: SaveKind) {
  switch (kind) {
    case 'favorite':
      return 'We couldn’t save your favorite right now. Please try again.';
    case 'profile':
      return 'We couldn’t save your profile right now. Please try again.';
    case 'meal':
    default:
      return 'We couldn’t save your meal right now. Please try again.';
  }
}

export function logWriteStart(action: string, details: LogDetails = {}) {
  console.info(`[db] ${action}.start`, {
    ...safeDetails(details),
  });
}

export function logWriteSuccess(action: string, details: LogDetails = {}) {
  console.info(`[db] ${action}.success`, safeDetails(details));
}

export function logConnectionReady(action: string, details: LogDetails = {}) {
  console.info(`[db] ${action}.connected`, {
    ...safeDetails(details),
  });
}

export function logWriteFailure(action: string, error: unknown, details: LogDetails = {}) {
  console.error(`[db] ${action}.failure`, {
    ...safeDetails(details),
    errorName: error instanceof Error && /^(?:PrismaClient\w+Error|Error|TypeError|SyntaxError)$/.test(error.name) ? error.name : 'UnknownError',
    prismaCode: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null,
  });
}

function safeDetails(details: LogDetails) {
  return Object.fromEntries(Object.entries(details).flatMap<[string, string | number | boolean]>(([key, value]) => {
    if (typeof value === 'number' || typeof value === 'boolean') return [[key, value]];
    if (key === 'userId' && typeof value === 'string') return [['userHash', rateIdentity(value).slice(0, 20)]];
    if ((key === 'traceId' || key === 'stage') && typeof value === 'string' && /^[a-z.0-9-]{1,100}$/i.test(value)) {
      return [[key, value]];
    }
    return [];
  }));
}

export function isDatabaseWriteError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError ||
    error instanceof Prisma.PrismaClientInitializationError ||
    message.includes('readonly database') ||
    message.includes('database') ||
    message.includes('connectorerror')
  );
}
