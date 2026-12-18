import { waitForPyWebviewApi } from './bridge';
import { NativeAdapterError, normalizeNativeError } from './errors';
import { NATIVE_COMMANDS, type PyWebviewApi, type Workspace } from './types';
import {
  assertValidItemId,
  assertValidTargetId,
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
