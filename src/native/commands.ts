import { invoke } from '@tauri-apps/api/core';
import { normalizeNativeError } from './errors';
import { TAURI_COMMANDS, type Workspace } from './types';
import {
  assertValidItemId,
  assertValidTargetId,
  validateLaunchResult,
  validateWorkspace,
} from './validators';

export async function getWorkspace(): Promise<Workspace> {
  const command = TAURI_COMMANDS.GET_WORKSPACE;

  try {
    const response = await invoke<unknown>(command);
    return validateWorkspace(response, command);
  } catch (error) {
    throw normalizeNativeError(error, command);
  }
}

export async function assignItem(
  itemId: string,
  targetId: string | null,
): Promise<Workspace> {
  const command = TAURI_COMMANDS.ASSIGN_ITEM;
  assertValidItemId(itemId, command);
  assertValidTargetId(targetId, command);

  try {
    const response = await invoke<unknown>(command, { itemId, targetId });
    return validateWorkspace(response, command);
  } catch (error) {
    throw normalizeNativeError(error, command);
  }
}

export async function launchItem(itemId: string): Promise<void> {
  const command = TAURI_COMMANDS.LAUNCH_ITEM;
  assertValidItemId(itemId, command);

  try {
    const response = await invoke<unknown>(command, { itemId });
    validateLaunchResult(response, command);
  } catch (error) {
    throw normalizeNativeError(error, command);
  }
}
