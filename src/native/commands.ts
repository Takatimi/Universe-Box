import { waitForPyWebviewApi } from './bridge';
import { NativeAdapterError, normalizeNativeError } from './errors';
import {
  NATIVE_COMMANDS,
  type AppearanceSettings,
  type ApplyAutoClassifyPayload,
  type ApplyAutoClassifyResult,
  type AssignItemsBatchPayload,
  type AssignItemsBatchResult,
  type AutoRulesConfig,
  type CleanupMissingItemsPayload,
  type CleanupMissingItemsResult,
  type ClearUsageStatsPayload,
  type ConfigBackupSection,
  type CopyItemPathResult,
  type ExportConfigPayload,
  type ExportConfigResult,
  type HideToTrayResult,
  type HotkeySettingsPayload,
  type HotkeySettingsState,
  type ImportConfigPayload,
  type ImportConfigResult,
  type ItemMetaState,
  type LaunchGroupResult,
  type LaunchProfilesState,
  type LaunchTargetGroupPayload,
  type OpenItemAsAdminResult,
  type PickImportConfigPayload,
  type PickImportConfigResult,
  type PickMode,
  type PinKind,
  type PreviewAutoClassifyPayload,
  type PreviewAutoClassifyResult,
  type PyWebviewApi,
  type RelocateMissingItemPayload,
  type RelocateMissingItemResult,
  type RevealItemInExplorerResult,
  type SaveAutoRulesPayload,
  type SetItemMetaPayload,
  type SetItemMetaResult,
  type SetLaunchProfilePayload,
  type SetLaunchProfileResult,
  type SetSortModePayload,
  type SettingsSnapshot,
  type TargetPatch,
  type TargetRole,
  type UsageStatsState,
  type Workspace,
} from './types';
import {
  assertValidAppearance,
  assertValidApplyAutoClassifyPayload,
  assertValidAssignItemsBatchPayload,
  assertValidAutostartEnabled,
  assertValidCleanupMissingItemsPayload,
  assertValidClearUsageStatsPayload,
  assertValidExportConfigPayload,
  assertValidHotkeySettingsPayload,
  assertValidImportConfigPayload,
  assertValidItemId,
  assertValidLaunchTargetGroupPayload,
  assertValidNonEmptyTargetId,
  assertValidOrderedIds,
  assertValidPickImportConfigPayload,
  assertValidPickMode,
  assertValidPinKind,
  assertValidPinned,
  assertValidPreviewAutoClassifyPayload,
  assertValidRelocateMissingItemPayload,
  assertValidSaveAutoRulesPayload,
  assertValidSetItemMetaPayload,
  assertValidSetLaunchProfilePayload,
  assertValidSetSortModePayload,
  assertValidTargetId,
  assertValidTargetName,
  assertValidTargetPatch,
  assertValidTargetRole,
  unwrapEnvelope,
  validateApplyAutoClassifyResult,
  validateAssignItemsBatchResult,
  validateAutoRulesConfig,
  validateCleanupMissingItemsResult,
  validateCopyItemPathResult,
  validateExportConfigResult,
  validateHideToTrayResult,
  validateHotkeySettingsState,
  validateImportConfigResult,
  validateItemMetaState,
  validateLaunchGroupResult,
  validateLaunchProfilesState,
  validateLaunchResult,
  validateOpenItemAsAdminResult,
  validatePickImportConfigResult,
  validatePreviewAutoClassifyResult,
  validateRelocateMissingItemResult,
  validateRevealItemInExplorerResult,
  validateSaveAutoRulesResponse,
  validateSetItemMetaResult,
  validateSetLaunchProfileResult,
  validateSettingsSnapshot,
  validateUsageStatsState,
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

export async function assignItemsBatch(
  payload: AssignItemsBatchPayload,
): Promise<AssignItemsBatchResult> {
  const command = NATIVE_COMMANDS.ASSIGN_ITEMS_BATCH;
  const sanitized = assertValidAssignItemsBatchPayload(payload, command);

  const data = await invokePyWebviewMethod(command, sanitized);
  return validateAssignItemsBatchResult(data, command);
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

export async function commitExternalDrop(nonce: string, targetId: string): Promise<Workspace> {
  const command = NATIVE_COMMANDS.COMMIT_EXTERNAL_DROP;
  assertValidItemId(nonce, command);
  assertValidNonEmptyTargetId(targetId, command);

  const data = await invokePyWebviewMethod(command, nonce, targetId);
  return validateWorkspace(data, command);
}

export async function getSettings(): Promise<SettingsSnapshot> {
  const command = NATIVE_COMMANDS.GET_SETTINGS;
  const data = await invokePyWebviewMethod(command);
  return validateSettingsSnapshot(data, command);
}

export async function setAutostart(enabled: boolean): Promise<SettingsSnapshot> {
  const command = NATIVE_COMMANDS.SET_AUTOSTART;
  assertValidAutostartEnabled(enabled, command);

  const data = await invokePyWebviewMethod(command, enabled);
  return validateSettingsSnapshot(data, command);
}

export async function saveAppearance(
  appearance: AppearanceSettings,
): Promise<SettingsSnapshot> {
  const command = NATIVE_COMMANDS.SAVE_APPEARANCE;
  const sanitized = assertValidAppearance(appearance, command);

  const data = await invokePyWebviewMethod(command, sanitized);
  return validateSettingsSnapshot(data, command);
}

export async function resetAppearance(): Promise<SettingsSnapshot> {
  const command = NATIVE_COMMANDS.RESET_APPEARANCE;
  const data = await invokePyWebviewMethod(command);
  return validateSettingsSnapshot(data, command);
}

export async function getHotkeySettings(): Promise<HotkeySettingsState> {
  const command = NATIVE_COMMANDS.GET_HOTKEY_SETTINGS;
  const data = await invokePyWebviewMethod(command);
  return validateHotkeySettingsState(data, command);
}

export async function setHotkeySettings(
  payload: HotkeySettingsPayload,
): Promise<HotkeySettingsState> {
  const command = NATIVE_COMMANDS.SET_HOTKEY_SETTINGS;
  const sanitized = assertValidHotkeySettingsPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateHotkeySettingsState(data, command);
}

export async function hideToTray(): Promise<HideToTrayResult> {
  const command = NATIVE_COMMANDS.HIDE_TO_TRAY;
  const data = await invokePyWebviewMethod(command);
  return validateHideToTrayResult(data, command);
}

export async function getLaunchProfiles(): Promise<LaunchProfilesState> {
  const command = NATIVE_COMMANDS.GET_LAUNCH_PROFILES;
  const data = await invokePyWebviewMethod(command);
  return validateLaunchProfilesState(data, command);
}

export async function setLaunchProfile(
  payload: SetLaunchProfilePayload,
): Promise<SetLaunchProfileResult> {
  const command = NATIVE_COMMANDS.SET_LAUNCH_PROFILE;
  const sanitized = assertValidSetLaunchProfilePayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateSetLaunchProfileResult(data, command);
}

export async function launchTargetGroup(
  payload: LaunchTargetGroupPayload,
): Promise<LaunchGroupResult> {
  const command = NATIVE_COMMANDS.LAUNCH_TARGET_GROUP;
  const sanitized = assertValidLaunchTargetGroupPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateLaunchGroupResult(data, command);
}

export async function getItemMeta(): Promise<ItemMetaState> {
  const command = NATIVE_COMMANDS.GET_ITEM_META;
  const data = await invokePyWebviewMethod(command);
  return validateItemMetaState(data, command);
}

export async function setItemMeta(payload: SetItemMetaPayload): Promise<SetItemMetaResult> {
  const command = NATIVE_COMMANDS.SET_ITEM_META;
  const sanitized = assertValidSetItemMetaPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateSetItemMetaResult(data, command);
}

export async function revealItemInExplorer(
  itemId: string,
): Promise<RevealItemInExplorerResult> {
  const command = NATIVE_COMMANDS.REVEAL_ITEM_IN_EXPLORER;
  assertValidItemId(itemId, command);
  const data = await invokePyWebviewMethod(command, itemId);
  return validateRevealItemInExplorerResult(data, command);
}

export async function openItemAsAdmin(itemId: string): Promise<OpenItemAsAdminResult> {
  const command = NATIVE_COMMANDS.OPEN_ITEM_AS_ADMIN;
  assertValidItemId(itemId, command);
  const data = await invokePyWebviewMethod(command, itemId);
  return validateOpenItemAsAdminResult(data, command);
}

export async function copyItemPath(itemId: string): Promise<CopyItemPathResult> {
  const command = NATIVE_COMMANDS.COPY_ITEM_PATH;
  assertValidItemId(itemId, command);
  const data = await invokePyWebviewMethod(command, itemId);
  return validateCopyItemPathResult(data, command);
}

export async function relocateMissingItem(
  payload: RelocateMissingItemPayload,
): Promise<RelocateMissingItemResult> {
  const command = NATIVE_COMMANDS.RELOCATE_MISSING_ITEM;
  const sanitized = assertValidRelocateMissingItemPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateRelocateMissingItemResult(data, command);
}

export async function cleanupMissingItems(
  payload?: CleanupMissingItemsPayload,
): Promise<CleanupMissingItemsResult> {
  const command = NATIVE_COMMANDS.CLEANUP_MISSING_ITEMS;
  const sanitized = assertValidCleanupMissingItemsPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateCleanupMissingItemsResult(data, command);
}

export async function getUsageStats(): Promise<UsageStatsState> {
  const command = NATIVE_COMMANDS.GET_USAGE_STATS;
  const data = await invokePyWebviewMethod(command);
  return validateUsageStatsState(data, command);
}

export async function setSortMode(payload: SetSortModePayload): Promise<UsageStatsState> {
  const command = NATIVE_COMMANDS.SET_SORT_MODE;
  const sanitized = assertValidSetSortModePayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateUsageStatsState(data, command);
}

export async function clearUsageStats(
  payload?: ClearUsageStatsPayload,
): Promise<UsageStatsState> {
  const command = NATIVE_COMMANDS.CLEAR_USAGE_STATS;
  const sanitized = assertValidClearUsageStatsPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateUsageStatsState(data, command);
}

export async function getAutoRules(): Promise<AutoRulesConfig> {
  const command = NATIVE_COMMANDS.GET_AUTO_RULES;
  const data = await invokePyWebviewMethod(command);
  return validateAutoRulesConfig(data, command);
}

export async function saveAutoRules(
  payload: SaveAutoRulesPayload,
): Promise<AutoRulesConfig> {
  const command = NATIVE_COMMANDS.SAVE_AUTO_RULES;
  const sanitized = assertValidSaveAutoRulesPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateSaveAutoRulesResponse(data, command);
}

export async function previewAutoClassify(
  payload?: PreviewAutoClassifyPayload,
): Promise<PreviewAutoClassifyResult> {
  const command = NATIVE_COMMANDS.PREVIEW_AUTO_CLASSIFY;
  const sanitized = assertValidPreviewAutoClassifyPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validatePreviewAutoClassifyResult(data, command);
}

export async function applyAutoClassify(
  payload?: ApplyAutoClassifyPayload,
): Promise<ApplyAutoClassifyResult> {
  const command = NATIVE_COMMANDS.APPLY_AUTO_CLASSIFY;
  const sanitized = assertValidApplyAutoClassifyPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateApplyAutoClassifyResult(data, command);
}

export async function exportConfig(
  payload?: ExportConfigPayload,
): Promise<ExportConfigResult> {
  const command = NATIVE_COMMANDS.EXPORT_CONFIG;
  const sanitized = assertValidExportConfigPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateExportConfigResult(data, command);
}

export async function pickImportConfig(
  payload?: PickImportConfigPayload,
): Promise<PickImportConfigResult> {
  const command = NATIVE_COMMANDS.PICK_IMPORT_CONFIG;
  const sanitized = assertValidPickImportConfigPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validatePickImportConfigResult(data, command);
}

export async function importConfig(
  payload: ImportConfigPayload,
): Promise<ImportConfigResult> {
  const command = NATIVE_COMMANDS.IMPORT_CONFIG;
  const sanitized = assertValidImportConfigPayload(payload, command);
  const data = await invokePyWebviewMethod(command, sanitized);
  return validateImportConfigResult(data, command);
}

export type { ConfigBackupSection };
