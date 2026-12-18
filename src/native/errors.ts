import {
  APP_ERROR_CODES,
  type AppError,
  type AppErrorCode,
  type NativeAdapterErrorCode,
  type NativeErrorSource,
} from './types';

const WINDOWS_ABSOLUTE_PATH_PATTERN = /[a-zA-Z]:\\[^\s"'`<>|]+/g;
const UNC_PATH_PATTERN = /\\\\[^\s"'`<>|]+\\[^\s"'`<>|]+/g;
const POSIX_ABSOLUTE_PATH_PATTERN = /(^|[\s"'`(])(\/(?:Users|home|var|etc|tmp|opt|Volumes|mnt)\/[^\s"'`<>|)]+)/g;

export function sanitizeErrorMessage(message: string): string {
  const sanitized = message
    .replace(WINDOWS_ABSOLUTE_PATH_PATTERN, '<redacted-path>')
    .replace(UNC_PATH_PATTERN, '<redacted-path>')
    .replace(POSIX_ABSOLUTE_PATH_PATTERN, '$1<redacted-path>')
    .trim();

  return sanitized.length > 0 ? sanitized : 'Unknown native adapter error';
}

export class NativeAdapterError extends Error {
  readonly code: NativeAdapterErrorCode;
  readonly source: NativeErrorSource;
  readonly operation?: string;
  override readonly cause?: unknown;

  constructor(options: {
    code: NativeAdapterErrorCode;
    message: string;
    source: NativeErrorSource;
    operation?: string;
    cause?: unknown;
  }) {
    super(sanitizeErrorMessage(options.message));
    this.name = 'NativeAdapterError';
    this.code = options.code;
    this.source = options.source;
    this.operation = options.operation;
    this.cause = options.cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.code === 'string' &&
    APP_ERROR_CODES.has(candidate.code as AppErrorCode) &&
    typeof candidate.message === 'string'
  );
}

export function isNativeAdapterError(value: unknown): value is NativeAdapterError {
  return value instanceof NativeAdapterError;
}

export function isTauriRuntime(): boolean {
  if (typeof globalThis === 'undefined') {
    return false;
  }

  const g = globalThis as Record<string, unknown>;
  if ('__TAURI_INTERNALS__' in g && g.__TAURI_INTERNALS__ != null) {
    return true;
  }

  if ('isTauri' in g && g.isTauri === true) {
    return true;
  }

  const win = g.window as Record<string, unknown> | undefined;
  return Boolean(win && '__TAURI_INTERNALS__' in win && win.__TAURI_INTERNALS__ != null);
}

function tryParseSerializedAppError(raw: unknown): AppError | null {
  if (isAppError(raw)) {
    return raw;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isAppError(parsed)) {
          return parsed;
        }
      } catch {
        // Ignore invalid JSON string and fall through to bridge error normalization.
      }
    }
  }

  return null;
}

export function normalizeNativeError(error: unknown, operation: string): NativeAdapterError {
  if (isNativeAdapterError(error)) {
    return error;
  }

  const appError = tryParseSerializedAppError(error);
  if (appError !== null) {
    return new NativeAdapterError({
      code: appError.code,
      message: appError.message,
      source: 'backend',
      operation,
      cause: error,
    });
  }

  if (!isTauriRuntime()) {
    return new NativeAdapterError({
      code: 'TAURI_UNAVAILABLE',
      message: `Tauri runtime is not available for "${operation}"`,
      source: 'adapter',
      operation,
      cause: error,
    });
  }

  const detail =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : `Tauri bridge call failed for "${operation}"`;

  return new NativeAdapterError({
    code: 'BRIDGE_ERROR',
    message: detail,
    source: 'adapter',
    operation,
    cause: error,
  });
}
