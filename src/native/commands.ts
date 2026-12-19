import { waitForPyWebviewApi } from './bridge';
import { getBrowserWindow, NativeAdapterError, normalizeNativeError } from './errors';
import {
  NATIVE_COMMANDS,
  type PickMode,
  type PinKind,
  type PyWebviewApi,
  type TargetPatch,
  type TargetRole,
  type Workspace,
} from './types';
import {
  assertValidItemId,
  assertValidNonEmptyTargetId,
  assertValidOrderedIds,
  assertValidPickMode,
  assertValidPinKind,
  assertValidPinned,
  assertValidTargetId,
  assertValidTargetName,
  assertValidTargetPatch,
  assertValidTargetRole,
  unwrapEnvelope,
  validateLaunchResult,
  validateWorkspace,
} from './validators';

async function invokePyWebviewMethod<K extends keyof PyWebviewApi>(
  method: K,
  ...args: Parameters<PyWebviewApi[K]>
): Promise<unknown> {
  try {
    const api = await waitForPyWebviewApi(method);
    const fn = api[method];

    if (typeof fn !== 'function') {
      throw new NativeAdapterError({
        code: 'BRIDGE_ERROR',
        message: `window.pywebview.api.${method} is not available`,
        source: 'adapter',
        operation: method,
      });
    }

    const rawResponse = await (fn as (...callArgs: unknown[]) => unknown)(...args);
    return unwrapEnvelope(rawResponse, method);
  } catch (error) {
    throw normalizeNativeError(error, method);
  }
}

export async function getWorkspace(): Promise<Workspace> {
  const command = NATIVE_COMMANDS.GET_WORKSPACE;
  const data = await invokePyWebviewMethod(command);
  return validateWorkspace(data, command);
}

export async function assignItem(
  itemId: string,
  targetId: string | null,
): Promise<Workspace> {
  const command = NATIVE_COMMANDS.ASSIGN_ITEM;
  assertValidItemId(itemId, command);
  assertValidTargetId(targetId, command);

  const data = await invokePyWebviewMethod(command, itemId, targetId);
  return validateWorkspace(data, command);
}

export async function launchItem(itemId: string): Promise<void> {
  const command = NATIVE_COMMANDS.LAUNCH_ITEM;
  assertValidItemId(itemId, command);

  const data = await invokePyWebviewMethod(command, itemId);
  validateLaunchResult(data, command);
}

export async function createTarget(
  name: string,
  role: TargetRole,
  parentId?: string | null,
): Promise<Workspace> {
  const command = NATIVE_COMMANDS.CREATE_TARGET;
  const trimmedName = assertValidTargetName(name, command);
  assertValidTargetRole(role, command);
  if (parentId !== undefined) {
    assertValidTargetId(parentId, command);
  }

  const data =
    parentId === undefined
      ? await invokePyWebviewMethod(command, trimmedName, role)
      : await invokePyWebviewMethod(command, trimmedName, role, parentId);
  return validateWorkspace(data, command);
}

export async function updateTarget(
  targetId: string,
  patch: TargetPatch,
): Promise<Workspace> {
  const command = NATIVE_COMMANDS.UPDATE_TARGET;
  assertValidNonEmptyTargetId(targetId, command);
  const sanitizedPatch = assertValidTargetPatch(patch, command);

  const data = await invokePyWebviewMethod(command, targetId, sanitizedPatch);
  return validateWorkspace(data, command);
}

export async function deleteTarget(
  targetId: string,
  reassignToTargetId: string | null,
): Promise<Workspace> {
  const command = NATIVE_COMMANDS.DELETE_TARGET;
  assertValidNonEmptyTargetId(targetId, command);
  assertValidTargetId(reassignToTargetId, command);

  const data = await invokePyWebviewMethod(command, targetId, reassignToTargetId);
  return validateWorkspace(data, command);
}

export async function reorderTargets(orderedIds: string[]): Promise<Workspace> {
  const command = NATIVE_COMMANDS.REORDER_TARGETS;
  assertValidOrderedIds(orderedIds, command);

  const data = await invokePyWebviewMethod(command, orderedIds);
  return validateWorkspace(data, command);
}

export async function setPinned(
  kind: PinKind,
  id: string,
  pinned: boolean,
): Promise<Workspace> {
  const command = NATIVE_COMMANDS.SET_PINNED;
  assertValidPinKind(kind, command);
  assertValidItemId(id, command);
  assertValidPinned(pinned, command);

  const data = await invokePyWebviewMethod(command, kind, id, pinned);
  return validateWorkspace(data, command);
}

export async function pickExternalItems(
  targetId: string | null,
  mode?: PickMode,
): Promise<Workspace> {
  const command = NATIVE_COMMANDS.PICK_EXTERNAL_ITEMS;
  assertValidTargetId(targetId, command);
  if (mode !== undefined) {
    assertValidPickMode(mode, command);
  }

  const data =
    mode === undefined
      ? await invokePyWebviewMethod(command, targetId)
      : await invokePyWebviewMethod(command, targetId, mode);
  return validateWorkspace(data, command);
}

export async function removeExternalItem(itemId: string): Promise<Workspace> {
  const command = NATIVE_COMMANDS.REMOVE_EXTERNAL_ITEM;
  assertValidItemId(itemId, command);

  const data = await invokePyWebviewMethod(command, itemId);
  return validateWorkspace(data, command);
}

export function armExternalDrop(nonce: string, targetId: string): void {
  const command = NATIVE_COMMANDS.ARM_EXTERNAL_DROP;
  assertValidItemId(nonce, command);
  assertValidNonEmptyTargetId(targetId, command);

  const win = getBrowserWindow();
  const fn = win?.pywebview?.api?.arm_external_drop;
  if (typeof fn !== 'function') {
    throw new NativeAdapterError({
      code: 'BRIDGE_ERROR',
      message: `window.pywebview.api.${command} is not available`,
      source: 'adapter',
      operation: command,
    });
  }

  try {
    const raw = fn(nonce, targetId);
    if (raw && typeof (raw as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(raw).catch(() => {
        // Fire-and-forget arm call: suppress unhandled rejection; commit_external_drop surfaces errors.
      });
    } else if (raw !== undefined && raw !== null) {
      unwrapEnvelope(raw, command);
    }
  } catch (error) {
    throw normalizeNativeError(error, command);
  }
}

export async function commitExternalDrop(nonce: string, targetId: string): Promise<Workspace> {
  const command = NATIVE_COMMANDS.COMMIT_EXTERNAL_DROP;
  assertValidItemId(nonce, command);
  assertValidNonEmptyTargetId(targetId, command);

  const data = await invokePyWebviewMethod(command, nonce, targetId);
  return validateWorkspace(data, command);
}
