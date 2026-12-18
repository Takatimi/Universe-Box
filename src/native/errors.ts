import {
  APP_ERROR_CODES,
  type AppError,
  type AppErrorCode,
  type NativeAdapterErrorCode,
  type NativeErrorSource,
  type PyWebviewNamespace,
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

export function getBrowserWindow(): (Window & { pywebview?: PyWebviewNamespace }) | null {
  if (typeof globalThis === 'undefined') {
    return null;
  }

  const win = (globalThis as Record<string, unknown>).window;
  if (typeof win !== 'object' || win === null) {
    return null;
  }

  return win as Window & { pywebview?: PyWebviewNamespace };
}

export function isPyWebviewRuntime(): boolean {
  const win = getBrowserWindow();
  return Boolean(win && typeof win.pywebview === 'object' && win.pywebview !== null);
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
        // Ignore non-JSON strings and fall through to bridge error normalization.
      }
    }
  }

  return null;
}

export function normalizeBackendEnvelopeError(
  rawError: { code: string; message: string },
  operation: string,
): NativeAdapterError {
  const code: NativeAdapterErrorCode = APP_ERROR_CODES.has(rawError.code as AppErrorCode)
    ? (rawError.code as AppErrorCode)
    : 'INTERNAL';

  return new NativeAdapterError({
    code,
    message: rawError.message,
    source: 'backend',
    operation,
    cause: rawError,
  });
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

  if (!isPyWebviewRuntime()) {
    return new NativeAdapterError({
      code: 'PYWEBVIEW_UNAVAILABLE',
      message: `pywebview runtime is not available for "${operation}"`,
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
        : `pywebview bridge call failed for "${operation}"`;

  return new NativeAdapterError({
    code: 'BRIDGE_ERROR',
    message: detail,
    source: 'adapter',
    operation,
    cause: error,
  });
}
