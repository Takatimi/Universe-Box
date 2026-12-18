import { NativeAdapterError, normalizeBackendEnvelopeError } from './errors';
import type {
  DesktopItem,
  DesktopItemKind,
  DesktopItemSource,
  Target,
  WindowVisibilityChanged,
  Workspace,
} from './types';

const VALID_SOURCES: ReadonlySet<DesktopItemSource> = new Set<DesktopItemSource>([
  'user',
  'public',
]);

const VALID_KINDS: ReadonlySet<DesktopItemKind> = new Set<DesktopItemKind>([
  'file',
  'folder',
  'shortcut',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidArgument(operation: string, message: string): never {
  throw new NativeAdapterError({
    code: 'INVALID_ARGUMENT',
    message,
    source: 'adapter',
    operation,
  });
}

function invalidResponse(operation: string, message: string): never {
  throw new NativeAdapterError({
    code: 'INVALID_RESPONSE',
    message,
    source: 'adapter',
    operation,
  });
}

export function assertValidItemId(itemId: unknown, operation: string): asserts itemId is string {
  if (typeof itemId !== 'string' || itemId.trim().length === 0) {
    invalidArgument(operation, 'itemId must be a non-empty string');
  }
}

export function assertValidTargetId(
  targetId: unknown,
  operation: string,
): asserts targetId is string | null {
  if (targetId === null) {
    return;
  }

  if (typeof targetId !== 'string' || targetId.trim().length === 0) {
    invalidArgument(operation, 'targetId must be a non-empty string or null');
  }
}

export function assertCallback<T extends (...args: never[]) => void>(
  callback: unknown,
  operation: string,
): asserts callback is T {
  if (typeof callback !== 'function') {
    invalidArgument(operation, 'callback must be a function');
  }
}

export function unwrapEnvelope(value: unknown, operation: string): unknown {
  if (!isRecord(value) || typeof value.ok !== 'boolean') {
    invalidResponse(operation, 'pywebview response must be an envelope { ok, data | error }');
  }

  if (value.ok) {
    if (!('data' in value)) {
      invalidResponse(operation, 'pywebview success envelope is missing "data"');
    }
    return value.data;
  }

  if (!isRecord(value.error)) {
    invalidResponse(operation, 'pywebview error envelope is missing "error" object');
  }

  if (typeof value.error.code !== 'string' || value.error.code.trim().length === 0) {
    invalidResponse(operation, 'pywebview error envelope is missing valid "error.code"');
  }

  if (typeof value.error.message !== 'string') {
    invalidResponse(operation, 'pywebview error envelope is missing valid "error.message"');
  }

  throw normalizeBackendEnvelopeError(
    { code: value.error.code, message: value.error.message },
    operation,
  );
}

export function validateTarget(value: unknown, operation: string, index: number): Target {
  if (!isRecord(value)) {
    invalidResponse(operation, `targets[${index}] must be an object`);
  }

  if (typeof value.id !== 'string' || value.id.length === 0) {
    invalidResponse(operation, `targets[${index}].id must be a non-empty string`);
  }

  if (typeof value.name !== 'string') {
    invalidResponse(operation, `targets[${index}].name must be a string`);
  }

  return {
    id: value.id,
    name: value.name,
  };
}

export function validateDesktopItem(
  value: unknown,
  operation: string,
  index: number,
): DesktopItem {
  if (!isRecord(value)) {
    invalidResponse(operation, `items[${index}] must be an object`);
  }

  if (typeof value.id !== 'string' || value.id.length === 0) {
    invalidResponse(operation, `items[${index}].id must be a non-empty string`);
  }

  if (typeof value.name !== 'string') {
    invalidResponse(operation, `items[${index}].name must be a string`);
  }

  if (
    typeof value.source !== 'string' ||
    !VALID_SOURCES.has(value.source as DesktopItemSource)
  ) {
    invalidResponse(operation, `items[${index}].source must be "user" or "public"`);
  }

  if (typeof value.kind !== 'string' || !VALID_KINDS.has(value.kind as DesktopItemKind)) {
    invalidResponse(operation, `items[${index}].kind must be "file", "folder", or "shortcut"`);
  }

  if (value.iconUrl !== null && typeof value.iconUrl !== 'string') {
    invalidResponse(operation, `items[${index}].iconUrl must be a string or null`);
  }

  if (
    value.targetId !== null &&
    (typeof value.targetId !== 'string' || value.targetId.length === 0)
  ) {
    invalidResponse(operation, `items[${index}].targetId must be a non-empty string or null`);
  }

  return {
    id: value.id,
    name: value.name,
    source: value.source as DesktopItemSource,
    kind: value.kind as DesktopItemKind,
    iconUrl: value.iconUrl,
    targetId: value.targetId,
  };
}

export function validateWorkspace(value: unknown, operation: string): Workspace {
  if (!isRecord(value)) {
    invalidResponse(operation, 'workspace payload must be an object');
  }

  if (!Array.isArray(value.items)) {
    invalidResponse(operation, 'workspace.items must be an array');
  }

  if (!Array.isArray(value.targets)) {
    invalidResponse(operation, 'workspace.targets must be an array');
  }

  const items = value.items.map((item, index) => validateDesktopItem(item, operation, index));
  const targets = value.targets.map((target, index) => validateTarget(target, operation, index));

  return {
    items,
    targets,
  };
}

export function validateLaunchResult(value: unknown, operation: string): null {
  if (value !== null && value !== undefined) {
    invalidResponse(operation, 'launch_item response data must be null');
  }

  return null;
}

export function isWindowVisibilityChangedPayload(
  value: unknown,
): value is WindowVisibilityChanged {
  return isRecord(value) && typeof value.visible === 'boolean';
}
