import { NativeAdapterError, normalizeBackendEnvelopeError } from './errors';
import type {
  AppearanceSettings,
  AppearanceTheme,
  ApplyAutoClassifyPayload,
  ApplyAutoClassifyResult,
  AssignItemsBatchPayload,
  AssignItemsBatchResult,
  AutoClassifyMatchedBy,
  AutoClassifyRule,
  AutoClassifySuggestion,
  AutoRuleMatchMode,
  AutoRulesConfig,
  AutostartStatus,
  CleanupMissingItemsPayload,
  CleanupMissingItemsResult,
  ClearUsageStatsPayload,
  ConfigBackupSection,
  ConfigBackupSummary,
  CopyItemPathResult,
  DesktopItem,
  DesktopItemCategory,
  DesktopItemKind,
  DesktopItemSource,
  ExportConfigPayload,
  ExportConfigResult,
  HideToTrayResult,
  HotkeySettingsPayload,
  HotkeySettingsState,
  HotkeyStatus,
  ImportConfigPayload,
  ImportConfigResult,
  ItemMetaEntry,
  ItemMetaState,
  LaunchGroupItemResult,
  LaunchGroupItemStatus,
  LaunchGroupResult,
  LaunchProfileEntry,
  LaunchProfilesState,
  LaunchTargetGroupPayload,
  OpenItemAsAdminResult,
  PickImportConfigPayload,
  PickImportConfigResult,
  PickMode,
  PinKind,
  PreviewAutoClassifyPayload,
  PreviewAutoClassifyResult,
  RelocateMissingItemPayload,
  RelocateMissingItemResult,
  RevealItemInExplorerResult,
  SaveAutoRulesPayload,
  SetItemMetaPayload,
  SetItemMetaResult,
  SetLaunchProfilePayload,
  SetLaunchProfileResult,
  SetSortModePayload,
  SettingsSnapshot,
  Target,
  TargetPatch,
  TargetRole,
  UsageSortMode,
  UsageStatEntry,
  UsageStatsState,
  WindowVisibilityChanged,
  Workspace,
} from './types';

const VALID_SOURCES: ReadonlySet<DesktopItemSource> = new Set<DesktopItemSource>([
  'user',
  'public',
  'external',
]);

const VALID_KINDS: ReadonlySet<DesktopItemKind> = new Set<DesktopItemKind>([
  'file',
  'folder',
  'shortcut',
]);

const VALID_CATEGORIES: ReadonlySet<DesktopItemCategory> = new Set<DesktopItemCategory>([
  'app',
  'file',
  'folder',
  'other',
]);

const VALID_ROLES: ReadonlySet<TargetRole> = new Set<TargetRole>(['main', 'satellite']);
const VALID_PIN_KINDS: ReadonlySet<PinKind> = new Set<PinKind>(['item', 'target']);
const VALID_PICK_MODES: ReadonlySet<PickMode> = new Set<PickMode>(['file', 'folder']);
const VALID_APPEARANCE_THEMES: ReadonlySet<AppearanceTheme> = new Set<AppearanceTheme>([
  'deep_space',
  'aurora',
  'nebula',
  'amber',
]);
const VALID_HOTKEY_STATUSES: ReadonlySet<HotkeyStatus> = new Set<HotkeyStatus>([
  'active',
  'disabled',
  'conflict',
  'error',
]);
const VALID_LAUNCH_GROUP_ITEM_STATUSES: ReadonlySet<LaunchGroupItemStatus> =
  new Set<LaunchGroupItemStatus>(['launched', 'skipped_missing', 'failed']);
const ALLOWED_SET_LAUNCH_PROFILE_KEYS: ReadonlySet<string> = new Set([
  'target_id',
  'item_ids',
  'delay_ms',
]);
const ALLOWED_LAUNCH_TARGET_GROUP_KEYS: ReadonlySet<string> = new Set([
  'target_id',
  'item_ids',
  'delay_ms',
]);
const MAX_LAUNCH_DELAY_MS = 30000;
const MAX_ITEM_ALIAS_LENGTH = 80;
const MAX_ITEM_NOTE_LENGTH = 200;
const ALLOWED_SET_ITEM_META_KEYS: ReadonlySet<string> = new Set(['item_id', 'alias', 'note']);
const ALLOWED_RELOCATE_MISSING_KEYS: ReadonlySet<string> = new Set(['item_id', 'new_path']);
const ALLOWED_CLEANUP_MISSING_KEYS: ReadonlySet<string> = new Set(['item_ids']);
const VALID_USAGE_SORT_MODES: ReadonlySet<UsageSortMode> = new Set<UsageSortMode>([
  'default',
  'most_used',
  'recent',
]);
const ALLOWED_SET_SORT_MODE_KEYS: ReadonlySet<string> = new Set(['sort_mode']);
const ALLOWED_CLEAR_USAGE_STATS_KEYS: ReadonlySet<string> = new Set(['item_id']);
const ALLOWED_ASSIGN_ITEMS_BATCH_KEYS: ReadonlySet<string> = new Set(['item_ids', 'target_id']);
const VALID_AUTO_RULE_MATCH_MODES: ReadonlySet<AutoRuleMatchMode> = new Set<AutoRuleMatchMode>([
  'any',
  'all',
]);
const VALID_AUTO_CLASSIFY_MATCHED_BY: ReadonlySet<AutoClassifyMatchedBy> =
  new Set<AutoClassifyMatchedBy>(['extension', 'keyword', 'both']);
const ALLOWED_AUTO_RULE_KEYS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'enabled',
  'targetId',
  'extensions',
  'keywords',
  'matchMode',
]);
const ALLOWED_SAVE_AUTO_RULES_KEYS: ReadonlySet<string> = new Set(['autoApplyOnNew', 'rules']);
const ALLOWED_PREVIEW_AUTO_CLASSIFY_KEYS: ReadonlySet<string> = new Set(['rules']);
const ALLOWED_APPLY_AUTO_CLASSIFY_KEYS: ReadonlySet<string> = new Set(['itemIds', 'ruleId']);
const VALID_CONFIG_BACKUP_SECTIONS: ReadonlySet<ConfigBackupSection> =
  new Set<ConfigBackupSection>([
    'workspace',
    'appearance',
    'hotkey',
    'launchProfiles',
    'itemMeta',
    'autoRules',
    'usageStats',
  ]);
const ALLOWED_EXPORT_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'path',
  'includeUsageStats',
  'sections',
]);
const ALLOWED_PICK_IMPORT_CONFIG_KEYS: ReadonlySet<string> = new Set(['path']);
const ALLOWED_IMPORT_CONFIG_KEYS: ReadonlySet<string> = new Set(['path', 'sections']);
const AUTO_RULE_EXT_INVALID_CHARS = /[\s/\\:*?"<>|]/;
const MAX_AUTO_RULES_COUNT = 64;
const MAX_AUTO_RULE_NAME_LEN = 48;
const MAX_AUTO_RULE_ID_LEN = 64;
const MAX_AUTO_RULE_EXT_LEN = 20;
const MAX_AUTO_RULE_EXTENSIONS_COUNT = 32;
const MAX_AUTO_RULE_KEYWORDS_COUNT = 32;
const MAX_AUTO_RULE_KEYWORD_LEN = 48;
const NOTE_CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const ALLOWED_HOTKEY_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  'enabled',
  'accelerator',
  'focus_search',
]);
const HEX_ACCENT_PATTERN = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_APPEARANCE_KEYS: ReadonlySet<string> = new Set([
  'theme',
  'accent',
  'stardust_density',
  'soft_motion',
]);
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const THEME_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;
const MAX_TARGET_NAME_LENGTH = 24;
const MAX_ORBIT_INDEX = 15;
const MIN_ORBIT_RADIUS = 0.5;
const MAX_ORBIT_RADIUS = 2.0;
const MIN_ORBIT_SPEED = 0.25;
const MAX_ORBIT_SPEED = 4.0;

const ALLOWED_PATCH_KEYS: ReadonlySet<string> = new Set([
  'name',
  'parentId',
  'order',
  'orbitIndex',
  'orbitRadius',
  'orbitSpeed',
  'planetTheme',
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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function assertValidItemId(itemId: unknown, operation: string): asserts itemId is string {
  if (typeof itemId !== 'string' || itemId.trim().length === 0) {
    invalidArgument(operation, 'itemId must be a non-empty string');
  }
}

export function assertValidNonEmptyTargetId(
  targetId: unknown,
  operation: string,
): asserts targetId is string {
  if (typeof targetId !== 'string' || targetId.trim().length === 0) {
    invalidArgument(operation, 'targetId must be a non-empty string');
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

export function assertValidTargetName(name: unknown, operation: string): string {
  if (typeof name !== 'string') {
    invalidArgument(operation, 'name must be a string');
  }
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TARGET_NAME_LENGTH) {
    invalidArgument(
      operation,
      `name must be between 1 and ${MAX_TARGET_NAME_LENGTH} characters after trimming`,
    );
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    invalidArgument(operation, 'name must not contain control characters');
  }
  return trimmed;
}

export function assertValidTargetRole(
  role: unknown,
  operation: string,
): asserts role is TargetRole {
  if (typeof role !== 'string' || !VALID_ROLES.has(role as TargetRole)) {
    invalidArgument(operation, 'role must be "main" or "satellite"');
  }
}

export function assertValidTargetPatch(
  patch: unknown,
  operation: string,
): TargetPatch {
  if (!isRecord(patch)) {
    invalidArgument(operation, 'patch must be a plain object');
  }

  const keys = Object.keys(patch);
  if (keys.length === 0) {
    invalidArgument(operation, 'patch must contain at least one field');
  }

  const sanitized: TargetPatch = {};

  for (const key of keys) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      invalidArgument(operation, `patch contains unsupported field "${key}"`);
    }
    const val = patch[key];
    if (val === undefined) {
      continue;
    }

    if (key === 'name') {
      sanitized.name = assertValidTargetName(val, operation);
    } else if (key === 'parentId') {
      assertValidTargetId(val, operation);
      sanitized.parentId = val;
    } else if (key === 'order') {
      if (!isFiniteNumber(val) || !Number.isInteger(val) || val < 0) {
        invalidArgument(operation, 'patch.order must be a non-negative integer');
      }
      sanitized.order = val;
    } else if (key === 'orbitIndex') {
      if (val === null) {
        sanitized.orbitIndex = null;
      } else {
        if (!isFiniteNumber(val) || !Number.isInteger(val) || val < 0 || val > MAX_ORBIT_INDEX) {
          invalidArgument(operation, `patch.orbitIndex must be an integer in 0..${MAX_ORBIT_INDEX} or null`);
        }
        sanitized.orbitIndex = val;
      }
    } else if (key === 'orbitRadius') {
      if (val === null) {
        sanitized.orbitRadius = null;
      } else {
        if (!isFiniteNumber(val) || val < MIN_ORBIT_RADIUS || val > MAX_ORBIT_RADIUS) {
          invalidArgument(
            operation,
            `patch.orbitRadius must be a finite number in ${MIN_ORBIT_RADIUS}..${MAX_ORBIT_RADIUS} or null`,
          );
        }
        sanitized.orbitRadius = val;
      }
    } else if (key === 'orbitSpeed') {
      if (val === null) {
        sanitized.orbitSpeed = null;
      } else {
        if (!isFiniteNumber(val) || val < MIN_ORBIT_SPEED || val > MAX_ORBIT_SPEED) {
          invalidArgument(
            operation,
            `patch.orbitSpeed must be a finite number in ${MIN_ORBIT_SPEED}..${MAX_ORBIT_SPEED} or null`,
          );
        }
        sanitized.orbitSpeed = val;
      }
    } else if (key === 'planetTheme') {
      if (val === null) {
        sanitized.planetTheme = null;
      } else {
        if (typeof val !== 'string' || !THEME_PATTERN.test(val.trim())) {
          invalidArgument(operation, 'patch.planetTheme must match [a-zA-Z0-9_-]{1,32} or be null');
        }
        sanitized.planetTheme = val.trim();
      }
    }
  }

  if (Object.keys(sanitized).length === 0) {
    invalidArgument(operation, 'patch must contain at least one defined field');
  }

  return sanitized;
}

export function assertValidOrderedIds(
  orderedIds: unknown,
  operation: string,
): asserts orderedIds is string[] {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    invalidArgument(operation, 'orderedIds must be a non-empty string array');
  }

  const seen = new Set<string>();
  for (let i = 0; i < orderedIds.length; i++) {
    const id = orderedIds[i];
    if (typeof id !== 'string' || id.trim().length === 0) {
      invalidArgument(operation, `orderedIds[${i}] must be a non-empty string`);
    }
    if (seen.has(id)) {
      invalidArgument(operation, `orderedIds contains duplicate id "${id}"`);
    }
    seen.add(id);
  }
}

export function assertValidPinKind(kind: unknown, operation: string): asserts kind is PinKind {
  if (typeof kind !== 'string' || !VALID_PIN_KINDS.has(kind as PinKind)) {
    invalidArgument(operation, 'kind must be "item" or "target"');
  }
}

export function assertValidPinned(pinned: unknown, operation: string): asserts pinned is boolean {
  if (typeof pinned !== 'boolean') {
    invalidArgument(operation, 'pinned must be a boolean');
  }
}

export function assertValidPickMode(
  mode: unknown,
  operation: string,
): asserts mode is PickMode {
  if (typeof mode !== 'string' || !VALID_PICK_MODES.has(mode as PickMode)) {
    invalidArgument(operation, 'mode must be "file" or "folder"');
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

  const target: Target = {
    id: value.id,
    name: value.name,
  };

  if (value.role !== undefined) {
    if (typeof value.role !== 'string' || !VALID_ROLES.has(value.role as TargetRole)) {
      invalidResponse(operation, `targets[${index}].role must be "main" or "satellite"`);
    }
    target.role = value.role as TargetRole;
  }

  if (value.parentId !== undefined) {
    if (
      value.parentId !== null &&
      (typeof value.parentId !== 'string' || value.parentId.length === 0)
    ) {
      invalidResponse(operation, `targets[${index}].parentId must be a non-empty string or null`);
    }
    target.parentId = value.parentId;
  }

  if (value.order !== undefined) {
    if (!isFiniteNumber(value.order) || value.order < 0) {
      invalidResponse(operation, `targets[${index}].order must be a non-negative number`);
    }
    target.order = value.order;
  }

  if (value.pinned !== undefined) {
    if (typeof value.pinned !== 'boolean') {
      invalidResponse(operation, `targets[${index}].pinned must be a boolean`);
    }
    target.pinned = value.pinned;
  }

  if (value.orbitIndex !== undefined) {
    if (
      value.orbitIndex !== null &&
      (!isFiniteNumber(value.orbitIndex) || !Number.isInteger(value.orbitIndex) || value.orbitIndex < 0)
    ) {
      invalidResponse(operation, `targets[${index}].orbitIndex must be a non-negative integer or null`);
    }
    target.orbitIndex = value.orbitIndex;
  }

  if (value.orbitRadius !== undefined) {
    if (value.orbitRadius !== null && (!isFiniteNumber(value.orbitRadius) || value.orbitRadius <= 0)) {
      invalidResponse(operation, `targets[${index}].orbitRadius must be a positive number or null`);
    }
    target.orbitRadius = value.orbitRadius;
  }

  if (value.orbitSpeed !== undefined) {
    if (value.orbitSpeed !== null && (!isFiniteNumber(value.orbitSpeed) || value.orbitSpeed <= 0)) {
      invalidResponse(operation, `targets[${index}].orbitSpeed must be a positive number or null`);
    }
    target.orbitSpeed = value.orbitSpeed;
  }

  if (value.planetTheme !== undefined) {
    if (
      value.planetTheme !== null &&
      (typeof value.planetTheme !== 'string' || value.planetTheme.length === 0)
    ) {
      invalidResponse(operation, `targets[${index}].planetTheme must be a non-empty string or null`);
    }
    target.planetTheme = value.planetTheme;
  }

  return target;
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
    invalidResponse(operation, `items[${index}].source must be "user", "public", or "external"`);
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

  const item: DesktopItem = {
    id: value.id,
    name: value.name,
    source: value.source as DesktopItemSource,
    kind: value.kind as DesktopItemKind,
    iconUrl: value.iconUrl,
    targetId: value.targetId,
  };

  if (value.pinned !== undefined) {
    if (typeof value.pinned !== 'boolean') {
      invalidResponse(operation, `items[${index}].pinned must be a boolean`);
    }
    item.pinned = value.pinned;
  }

  if (value.pinOrder !== undefined) {
    if (!isFiniteNumber(value.pinOrder) || value.pinOrder < 0) {
      invalidResponse(operation, `items[${index}].pinOrder must be a non-negative number`);
    }
    item.pinOrder = value.pinOrder;
  }

  if (value.missing !== undefined) {
    if (typeof value.missing !== 'boolean') {
      invalidResponse(operation, `items[${index}].missing must be a boolean`);
    }
    item.missing = value.missing;
  }

  if (value.pinyinKeys !== undefined) {
    if (
      !Array.isArray(value.pinyinKeys) ||
      !value.pinyinKeys.every((entry) => typeof entry === 'string')
    ) {
      invalidResponse(operation, `items[${index}].pinyinKeys must be a string array`);
    }
    item.pinyinKeys = value.pinyinKeys as string[];
  }

  if (value.category !== undefined) {
    if (
      typeof value.category !== 'string' ||
      !VALID_CATEGORIES.has(value.category as DesktopItemCategory)
    ) {
      invalidResponse(
        operation,
        `items[${index}].category must be "app", "file", "folder", or "other"`,
      );
    }
    item.category = value.category as DesktopItemCategory;
  }

  if (value.targetExt !== undefined) {
    if (value.targetExt !== null && typeof value.targetExt !== 'string') {
      invalidResponse(operation, `items[${index}].targetExt must be a string or null`);
    }
    item.targetExt = value.targetExt;
  }

  return item;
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

  const workspace: Workspace = {
    items,
    targets,
  };

  if (value.schemaVersion !== undefined) {
    if (value.schemaVersion !== 1 && value.schemaVersion !== 2) {
      invalidResponse(operation, 'workspace.schemaVersion must be 1 or 2');
    }
    workspace.schemaVersion = value.schemaVersion;
  }

  return workspace;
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

export function assertValidAutostartEnabled(
  enabled: unknown,
  operation: string,
): asserts enabled is boolean {
  if (typeof enabled !== 'boolean') {
    invalidArgument(operation, 'enabled must be a strict boolean');
  }
}

function parseAppearance(
  value: unknown,
  operation: string,
  fail: (op: string, message: string) => never,
): AppearanceSettings {
  if (!isRecord(value)) {
    fail(operation, 'appearance must be an object');
  }

  for (const key of Object.keys(value)) {
    if (!ALLOWED_APPEARANCE_KEYS.has(key)) {
      fail(operation, `appearance contains unsupported field "${key}"`);
    }
  }

  if (
    typeof value.theme !== 'string' ||
    !VALID_APPEARANCE_THEMES.has(value.theme as AppearanceTheme)
  ) {
    fail(
      operation,
      'appearance.theme must be one of "deep_space", "aurora", "nebula", or "amber"',
    );
  }

  let accent: string | null;
  if (value.accent === null) {
    accent = null;
  } else if (typeof value.accent === 'string' && HEX_ACCENT_PATTERN.test(value.accent)) {
    accent = value.accent.toLowerCase();
  } else {
    fail(operation, 'appearance.accent must be null or a #RRGGBB hex string');
  }

  if (
    typeof value.stardust_density !== 'number' ||
    !Number.isInteger(value.stardust_density) ||
    value.stardust_density < 0 ||
    value.stardust_density > 100
  ) {
    fail(operation, 'appearance.stardust_density must be an integer between 0 and 100');
  }

  if (typeof value.soft_motion !== 'boolean') {
    fail(operation, 'appearance.soft_motion must be a strict boolean');
  }

  return {
    theme: value.theme as AppearanceTheme,
    accent,
    stardust_density: value.stardust_density,
    soft_motion: value.soft_motion,
  };
}

export function assertValidAppearance(
  value: unknown,
  operation: string,
): AppearanceSettings {
  return parseAppearance(value, operation, invalidArgument);
}

export function validateAppearanceSettings(
  value: unknown,
  operation: string,
): AppearanceSettings {
  return parseAppearance(value, operation, invalidResponse);
}

export function validateAutostartStatus(
  value: unknown,
  operation: string,
): AutostartStatus {
  if (!isRecord(value)) {
    invalidResponse(operation, 'autostart payload must be an object');
  }

  if (typeof value.enabled !== 'boolean') {
    invalidResponse(operation, 'autostart.enabled must be a boolean');
  }

  if (typeof value.supported !== 'boolean') {
    invalidResponse(operation, 'autostart.supported must be a boolean');
  }

  if (typeof value.conflict !== 'boolean') {
    invalidResponse(operation, 'autostart.conflict must be a boolean');
  }

  if (value.error !== null && typeof value.error !== 'string') {
    invalidResponse(operation, 'autostart.error must be a string or null');
  }

  return {
    enabled: value.enabled,
    supported: value.supported,
    conflict: value.conflict,
    error: value.error,
  };
}

export function validateSettingsSnapshot(
  value: unknown,
  operation: string,
): SettingsSnapshot {
  if (!isRecord(value)) {
    invalidResponse(operation, 'settings payload must be an object');
  }

  return {
    appearance: validateAppearanceSettings(value.appearance, operation),
    autostart: validateAutostartStatus(value.autostart, operation),
  };
}

export function assertValidHotkeySettingsPayload(
  value: unknown,
  operation: string,
): HotkeySettingsPayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'hotkey payload must be an object');
  }

  for (const key of Object.keys(value)) {
    if (!ALLOWED_HOTKEY_PAYLOAD_KEYS.has(key)) {
      invalidArgument(operation, `hotkey payload contains unsupported field "${key}"`);
    }
  }

  if (typeof value.enabled !== 'boolean') {
    invalidArgument(operation, 'hotkey.enabled must be a strict boolean');
  }

  if (typeof value.accelerator !== 'string' || value.accelerator.trim().length === 0) {
    invalidArgument(operation, 'hotkey.accelerator must be a non-empty string');
  }

  if (typeof value.focus_search !== 'boolean') {
    invalidArgument(operation, 'hotkey.focus_search must be a strict boolean');
  }

  return {
    enabled: value.enabled,
    accelerator: value.accelerator.trim(),
    focus_search: value.focus_search,
  };
}

export function validateHotkeySettingsState(
  value: unknown,
  operation: string,
): HotkeySettingsState {
  if (!isRecord(value)) {
    invalidResponse(operation, 'hotkey settings payload must be an object');
  }

  if (typeof value.enabled !== 'boolean') {
    invalidResponse(operation, 'hotkey.enabled must be a boolean');
  }

  if (typeof value.accelerator !== 'string' || value.accelerator.trim().length === 0) {
    invalidResponse(operation, 'hotkey.accelerator must be a non-empty string');
  }

  if (typeof value.focus_search !== 'boolean') {
    invalidResponse(operation, 'hotkey.focus_search must be a boolean');
  }

  if (typeof value.registered !== 'boolean') {
    invalidResponse(operation, 'hotkey.registered must be a boolean');
  }

  if (
    typeof value.status !== 'string' ||
    !VALID_HOTKEY_STATUSES.has(value.status as HotkeyStatus)
  ) {
    invalidResponse(
      operation,
      'hotkey.status must be one of "active", "disabled", "conflict", or "error"',
    );
  }

  if (value.error !== null && typeof value.error !== 'string') {
    invalidResponse(operation, 'hotkey.error must be a string or null');
  }

  if (
    typeof value.default_accelerator !== 'string' ||
    value.default_accelerator.trim().length === 0
  ) {
    invalidResponse(operation, 'hotkey.default_accelerator must be a non-empty string');
  }

  return {
    enabled: value.enabled,
    accelerator: value.accelerator.trim(),
    focus_search: value.focus_search,
    registered: value.registered,
    status: value.status as HotkeyStatus,
    error: value.error,
    default_accelerator: value.default_accelerator.trim(),
  };
}

export function validateHideToTrayResult(
  value: unknown,
  operation: string,
): HideToTrayResult {
  if (value === null || value === undefined) {
    return { ok: true };
  }
  if (!isRecord(value) || typeof value.ok !== 'boolean') {
    invalidResponse(operation, 'hide_to_tray response data must be { ok: boolean } or null');
  }
  return { ok: value.ok };
}

function assertValidDelayMs(
  value: unknown,
  operation: string,
  field: string,
  fail: (op: string, message: string) => never,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_LAUNCH_DELAY_MS
  ) {
    fail(operation, `${field} must be an integer between 0 and ${MAX_LAUNCH_DELAY_MS}`);
  }
  return value;
}

function assertValidItemIdList(
  value: unknown,
  operation: string,
  field: string,
  fail: (op: string, message: string) => never,
): string[] {
  if (!Array.isArray(value)) {
    fail(operation, `${field} must be an array of strings`);
  }
  const seen = new Set<string>();
  const sanitized: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const raw = value[i];
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      fail(operation, `${field}[${i}] must be a non-empty string`);
    }
    const id = raw.trim();
    if (seen.has(id)) {
      fail(operation, `${field} contains duplicate item id "${id}"`);
    }
    seen.add(id);
    sanitized.push(id);
  }
  return sanitized;
}

export function assertValidSetLaunchProfilePayload(
  value: unknown,
  operation: string,
): SetLaunchProfilePayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'set_launch_profile payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_SET_LAUNCH_PROFILE_KEYS.has(key)) {
      invalidArgument(operation, `set_launch_profile payload contains unsupported field "${key}"`);
    }
  }
  if (typeof value.target_id !== 'string' || value.target_id.trim().length === 0) {
    invalidArgument(operation, 'target_id must be a non-empty string');
  }
  let item_ids: string[] | null;
  if (value.item_ids === null) {
    item_ids = null;
  } else {
    item_ids = assertValidItemIdList(value.item_ids, operation, 'item_ids', invalidArgument);
  }

  const sanitized: SetLaunchProfilePayload = {
    target_id: value.target_id.trim(),
    item_ids,
  };
  if (value.delay_ms !== undefined) {
    sanitized.delay_ms = assertValidDelayMs(
      value.delay_ms,
      operation,
      'delay_ms',
      invalidArgument,
    );
  }
  return sanitized;
}

export function assertValidLaunchTargetGroupPayload(
  value: unknown,
  operation: string,
): LaunchTargetGroupPayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'launch_target_group payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_LAUNCH_TARGET_GROUP_KEYS.has(key)) {
      invalidArgument(operation, `launch_target_group payload contains unsupported field "${key}"`);
    }
  }
  if (typeof value.target_id !== 'string' || value.target_id.trim().length === 0) {
    invalidArgument(operation, 'target_id must be a non-empty string');
  }

  const sanitized: LaunchTargetGroupPayload = {
    target_id: value.target_id.trim(),
  };
  if (value.item_ids !== undefined) {
    sanitized.item_ids = assertValidItemIdList(
      value.item_ids,
      operation,
      'item_ids',
      invalidArgument,
    );
  }
  if (value.delay_ms !== undefined) {
    sanitized.delay_ms = assertValidDelayMs(
      value.delay_ms,
      operation,
      'delay_ms',
      invalidArgument,
    );
  }
  return sanitized;
}

export function validateLaunchProfileEntry(
  value: unknown,
  operation: string,
  targetKey: string,
): LaunchProfileEntry {
  if (!isRecord(value)) {
    invalidResponse(operation, `profiles.targets["${targetKey}"] must be an object`);
  }
  const item_ids = assertValidItemIdList(
    value.item_ids,
    operation,
    `profiles.targets["${targetKey}"].item_ids`,
    invalidResponse,
  );
  const delay_ms = assertValidDelayMs(
    value.delay_ms,
    operation,
    `profiles.targets["${targetKey}"].delay_ms`,
    invalidResponse,
  );
  return { item_ids, delay_ms };
}

export function validateLaunchProfilesState(
  value: unknown,
  operation: string,
): LaunchProfilesState {
  if (!isRecord(value)) {
    invalidResponse(operation, 'launch profiles payload must be an object');
  }
  if (typeof value.version !== 'number' || !Number.isInteger(value.version) || value.version < 1) {
    invalidResponse(operation, 'launch profiles version must be a positive integer');
  }
  const default_delay_ms = assertValidDelayMs(
    value.default_delay_ms,
    operation,
    'default_delay_ms',
    invalidResponse,
  );
  if (!isRecord(value.targets)) {
    invalidResponse(operation, 'launch profiles targets must be an object');
  }
  const targets: Record<string, LaunchProfileEntry> = {};
  for (const [key, entry] of Object.entries(value.targets)) {
    if (key.trim().length === 0) {
      invalidResponse(operation, 'launch profiles target key must be a non-empty string');
    }
    targets[key] = validateLaunchProfileEntry(entry, operation, key);
  }
  return {
    version: value.version,
    default_delay_ms,
    targets,
  };
}

export function validateSetLaunchProfileResult(
  value: unknown,
  operation: string,
): SetLaunchProfileResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'set_launch_profile response must be an object');
  }
  if (typeof value.target_id !== 'string' || value.target_id.trim().length === 0) {
    invalidResponse(operation, 'set_launch_profile response.target_id must be a non-empty string');
  }
  if (typeof value.configured !== 'boolean') {
    invalidResponse(operation, 'set_launch_profile response.configured must be a boolean');
  }
  let item_ids: string[] | null;
  if (value.item_ids === null) {
    item_ids = null;
  } else {
    item_ids = assertValidItemIdList(value.item_ids, operation, 'item_ids', invalidResponse);
  }
  const delay_ms = assertValidDelayMs(
    value.delay_ms,
    operation,
    'delay_ms',
    invalidResponse,
  );
  const profiles = validateLaunchProfilesState(value.profiles, operation);
  return {
    target_id: value.target_id.trim(),
    configured: value.configured,
    item_ids,
    delay_ms,
    profiles,
  };
}

export function validateLaunchGroupResult(
  value: unknown,
  operation: string,
): LaunchGroupResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'launch_target_group response must be an object');
  }
  if (typeof value.target_id !== 'string' || value.target_id.trim().length === 0) {
    invalidResponse(operation, 'launch_target_group response.target_id must be a non-empty string');
  }
  for (const field of ['total', 'launched', 'skipped_missing', 'failed'] as const) {
    const num = value[field];
    if (typeof num !== 'number' || !Number.isInteger(num) || num < 0) {
      invalidResponse(operation, `launch_target_group response.${field} must be a non-negative integer`);
    }
  }
  if (!Array.isArray(value.results)) {
    invalidResponse(operation, 'launch_target_group response.results must be an array');
  }
  const results: LaunchGroupItemResult[] = value.results.map((entry, idx) => {
    if (!isRecord(entry)) {
      invalidResponse(operation, `launch_target_group results[${idx}] must be an object`);
    }
    if (typeof entry.id !== 'string' || entry.id.trim().length === 0) {
      invalidResponse(operation, `launch_target_group results[${idx}].id must be a non-empty string`);
    }
    if (typeof entry.name !== 'string') {
      invalidResponse(operation, `launch_target_group results[${idx}].name must be a string`);
    }
    if (
      typeof entry.status !== 'string' ||
      !VALID_LAUNCH_GROUP_ITEM_STATUSES.has(entry.status as LaunchGroupItemStatus)
    ) {
      invalidResponse(
        operation,
        `launch_target_group results[${idx}].status must be "launched", "skipped_missing", or "failed"`,
      );
    }
    if (entry.error !== null && typeof entry.error !== 'string') {
      invalidResponse(operation, `launch_target_group results[${idx}].error must be a string or null`);
    }
    return {
      id: entry.id,
      name: entry.name,
      status: entry.status as LaunchGroupItemStatus,
      error: entry.error,
    };
  });

  return {
    target_id: value.target_id.trim(),
    total: value.total as number,
    launched: value.launched as number,
    skipped_missing: value.skipped_missing as number,
    failed: value.failed as number,
    results,
  };
}

function validateItemMetaEntry(
  value: unknown,
  operation: string,
  itemKey: string,
): ItemMetaEntry {
  if (!isRecord(value)) {
    invalidResponse(operation, `item meta entry "${itemKey}" must be an object`);
  }
  if (typeof value.alias !== 'string') {
    invalidResponse(operation, `item meta "${itemKey}".alias must be a string`);
  }
  if (typeof value.note !== 'string') {
    invalidResponse(operation, `item meta "${itemKey}".note must be a string`);
  }
  return {
    alias: value.alias,
    note: value.note,
  };
}

function validateItemMetaMap(
  value: unknown,
  operation: string,
): Record<string, ItemMetaEntry> {
  if (!isRecord(value)) {
    invalidResponse(operation, 'item meta items must be an object');
  }
  const items: Record<string, ItemMetaEntry> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key.trim().length === 0) {
      invalidResponse(operation, 'item meta key must be a non-empty string');
    }
    items[key] = validateItemMetaEntry(entry, operation, key);
  }
  return items;
}

export function validateItemMetaState(
  value: unknown,
  operation: string,
): ItemMetaState {
  if (!isRecord(value)) {
    invalidResponse(operation, 'get_item_meta response must be an object');
  }
  if (typeof value.version !== 'number' || !Number.isInteger(value.version) || value.version < 1) {
    invalidResponse(operation, 'get_item_meta response.version must be a positive integer');
  }
  return {
    version: value.version,
    items: validateItemMetaMap(value.items, operation),
  };
}

export function assertValidSetItemMetaPayload(
  value: unknown,
  operation: string,
): SetItemMetaPayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'set_item_meta payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_SET_ITEM_META_KEYS.has(key)) {
      invalidArgument(operation, `set_item_meta payload contains unsupported field "${key}"`);
    }
  }
  if (typeof value.item_id !== 'string' || value.item_id.trim().length === 0) {
    invalidArgument(operation, 'item_id must be a non-empty string');
  }
  if (typeof value.alias !== 'string') {
    invalidArgument(operation, 'alias must be a string');
  }
  if (typeof value.note !== 'string') {
    invalidArgument(operation, 'note must be a string');
  }
  const alias = value.alias.trim();
  const note = value.note.trim();
  if (alias.length > MAX_ITEM_ALIAS_LENGTH) {
    invalidArgument(operation, `alias must be at most ${MAX_ITEM_ALIAS_LENGTH} characters`);
  }
  if (CONTROL_CHAR_PATTERN.test(alias)) {
    invalidArgument(operation, 'alias must not contain control characters');
  }
  if (note.length > MAX_ITEM_NOTE_LENGTH) {
    invalidArgument(operation, `note must be at most ${MAX_ITEM_NOTE_LENGTH} characters`);
  }
  if (NOTE_CONTROL_CHAR_PATTERN.test(note)) {
    invalidArgument(operation, 'note must not contain control characters');
  }
  return {
    item_id: value.item_id.trim(),
    alias,
    note,
  };
}

export function validateSetItemMetaResult(
  value: unknown,
  operation: string,
): SetItemMetaResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'set_item_meta response must be an object');
  }
  if (typeof value.item_id !== 'string' || value.item_id.trim().length === 0) {
    invalidResponse(operation, 'set_item_meta response.item_id must be a non-empty string');
  }
  if (typeof value.alias !== 'string') {
    invalidResponse(operation, 'set_item_meta response.alias must be a string');
  }
  if (typeof value.note !== 'string') {
    invalidResponse(operation, 'set_item_meta response.note must be a string');
  }
  return {
    item_id: value.item_id.trim(),
    alias: value.alias,
    note: value.note,
    items: validateItemMetaMap(value.items, operation),
  };
}

export function validateRevealItemInExplorerResult(
  value: unknown,
  operation: string,
): RevealItemInExplorerResult {
  if (!isRecord(value) || typeof value.path !== 'string') {
    invalidResponse(operation, 'reveal_item_in_explorer response must be { path: string }');
  }
  return { path: value.path };
}

export function validateOpenItemAsAdminResult(
  value: unknown,
  operation: string,
): OpenItemAsAdminResult {
  if (
    !isRecord(value) ||
    typeof value.ok !== 'boolean' ||
    typeof value.cancelled !== 'boolean'
  ) {
    invalidResponse(
      operation,
      'open_item_as_admin response must be { ok: boolean, cancelled: boolean }',
    );
  }
  return {
    ok: value.ok,
    cancelled: value.cancelled,
  };
}

export function validateCopyItemPathResult(
  value: unknown,
  operation: string,
): CopyItemPathResult {
  if (
    !isRecord(value) ||
    typeof value.path !== 'string' ||
    typeof value.copied !== 'boolean'
  ) {
    invalidResponse(
      operation,
      'copy_item_path response must be { path: string, copied: boolean }',
    );
  }
  return {
    path: value.path,
    copied: value.copied,
  };
}

export function assertValidRelocateMissingItemPayload(
  value: unknown,
  operation: string,
): RelocateMissingItemPayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'relocate_missing_item payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_RELOCATE_MISSING_KEYS.has(key)) {
      invalidArgument(
        operation,
        `relocate_missing_item payload contains unsupported field "${key}"`,
      );
    }
  }
  if (typeof value.item_id !== 'string' || value.item_id.trim().length === 0) {
    invalidArgument(operation, 'item_id must be a non-empty string');
  }
  const sanitized: RelocateMissingItemPayload = {
    item_id: value.item_id.trim(),
  };
  if (value.new_path !== undefined && value.new_path !== null) {
    if (typeof value.new_path !== 'string' || value.new_path.trim().length === 0) {
      invalidArgument(operation, 'new_path must be a non-empty string when provided');
    }
    sanitized.new_path = value.new_path.trim();
  }
  return sanitized;
}

export function validateRelocateMissingItemResult(
  value: unknown,
  operation: string,
): RelocateMissingItemResult {
  if (!isRecord(value) || typeof value.cancelled !== 'boolean') {
    invalidResponse(operation, 'relocate_missing_item response must include boolean cancelled');
  }
  const result: RelocateMissingItemResult = {
    cancelled: value.cancelled,
  };
  if (value.item_id !== undefined && value.item_id !== null) {
    if (typeof value.item_id !== 'string' || value.item_id.trim().length === 0) {
      invalidResponse(operation, 'relocate_missing_item response.item_id must be a non-empty string');
    }
    result.item_id = value.item_id.trim();
  }
  if (value.path !== undefined && value.path !== null) {
    if (typeof value.path !== 'string') {
      invalidResponse(operation, 'relocate_missing_item response.path must be a string');
    }
    result.path = value.path;
  }
  if (value.snapshot !== undefined && value.snapshot !== null) {
    result.snapshot = validateWorkspace(value.snapshot, operation);
  }
  return result;
}

export function assertValidCleanupMissingItemsPayload(
  value: unknown,
  operation: string,
): CleanupMissingItemsPayload {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    invalidArgument(operation, 'cleanup_missing_items payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_CLEANUP_MISSING_KEYS.has(key)) {
      invalidArgument(
        operation,
        `cleanup_missing_items payload contains unsupported field "${key}"`,
      );
    }
  }
  if (value.item_ids === undefined) {
    return {};
  }
  return {
    item_ids: assertValidItemIdList(value.item_ids, operation, 'item_ids', invalidArgument),
  };
}

export function validateCleanupMissingItemsResult(
  value: unknown,
  operation: string,
): CleanupMissingItemsResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'cleanup_missing_items response must be an object');
  }
  const removed_ids = assertValidItemIdList(
    value.removed_ids,
    operation,
    'removed_ids',
    invalidResponse,
  );
  if (
    typeof value.removed_count !== 'number' ||
    !Number.isInteger(value.removed_count) ||
    value.removed_count < 0
  ) {
    invalidResponse(
      operation,
      'cleanup_missing_items response.removed_count must be a non-negative integer',
    );
  }
  const skipped_ids = assertValidItemIdList(
    value.skipped_ids,
    operation,
    'skipped_ids',
    invalidResponse,
  );
  const result: CleanupMissingItemsResult = {
    removed_ids,
    removed_count: value.removed_count,
    skipped_ids,
  };
  if (value.snapshot !== undefined && value.snapshot !== null) {
    result.snapshot = validateWorkspace(value.snapshot, operation);
  }
  return result;
}

export function assertValidSetSortModePayload(
  value: unknown,
  operation: string,
): SetSortModePayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'set_sort_mode payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_SET_SORT_MODE_KEYS.has(key)) {
      invalidArgument(operation, `set_sort_mode payload contains unsupported field "${key}"`);
    }
  }
  if (
    typeof value.sort_mode !== 'string' ||
    !VALID_USAGE_SORT_MODES.has(value.sort_mode as UsageSortMode)
  ) {
    invalidArgument(operation, 'sort_mode must be "default", "most_used", or "recent"');
  }
  return {
    sort_mode: value.sort_mode as UsageSortMode,
  };
}

export function assertValidClearUsageStatsPayload(
  value: unknown,
  operation: string,
): ClearUsageStatsPayload {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    invalidArgument(operation, 'clear_usage_stats payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_CLEAR_USAGE_STATS_KEYS.has(key)) {
      invalidArgument(operation, `clear_usage_stats payload contains unsupported field "${key}"`);
    }
  }
  if (value.item_id === undefined || value.item_id === null) {
    return {};
  }
  if (typeof value.item_id !== 'string' || value.item_id.trim().length === 0) {
    invalidArgument(operation, 'item_id must be a non-empty string when provided');
  }
  return {
    item_id: value.item_id.trim(),
  };
}

function validateUsageStatEntry(
  value: unknown,
  operation: string,
  itemKey: string,
): UsageStatEntry {
  if (!isRecord(value)) {
    invalidResponse(operation, `usage stats entry "${itemKey}" must be an object`);
  }
  if (
    typeof value.launch_count !== 'number' ||
    !Number.isInteger(value.launch_count) ||
    value.launch_count < 0
  ) {
    invalidResponse(
      operation,
      `usage stats "${itemKey}".launch_count must be a non-negative integer`,
    );
  }
  if (!isFiniteNumber(value.last_opened_at) || value.last_opened_at < 0) {
    invalidResponse(
      operation,
      `usage stats "${itemKey}".last_opened_at must be a non-negative finite number`,
    );
  }
  return {
    launch_count: value.launch_count,
    last_opened_at: value.last_opened_at,
  };
}

export function validateUsageStatsState(
  value: unknown,
  operation: string,
): UsageStatsState {
  if (!isRecord(value)) {
    invalidResponse(operation, `${operation} response must be an object`);
  }
  if (typeof value.version !== 'number' || !Number.isInteger(value.version) || value.version < 1) {
    invalidResponse(operation, `${operation} response.version must be a positive integer`);
  }
  if (
    typeof value.sort_mode !== 'string' ||
    !VALID_USAGE_SORT_MODES.has(value.sort_mode as UsageSortMode)
  ) {
    invalidResponse(
      operation,
      `${operation} response.sort_mode must be "default", "most_used", or "recent"`,
    );
  }
  if (!isRecord(value.items)) {
    invalidResponse(operation, `${operation} response.items must be an object`);
  }
  const items: Record<string, UsageStatEntry> = {};
  for (const [key, entry] of Object.entries(value.items)) {
    if (key.trim().length === 0) {
      invalidResponse(operation, `${operation} response.items key must be a non-empty string`);
    }
    items[key] = validateUsageStatEntry(entry, operation, key);
  }
  return {
    version: value.version,
    sort_mode: value.sort_mode as UsageSortMode,
    items,
  };
}

export function assertValidAssignItemsBatchPayload(
  value: unknown,
  operation: string,
): AssignItemsBatchPayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'assign_items_batch payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_ASSIGN_ITEMS_BATCH_KEYS.has(key)) {
      invalidArgument(
        operation,
        `assign_items_batch payload contains unsupported field "${key}"`,
      );
    }
  }
  if (!('target_id' in value)) {
    invalidArgument(operation, 'assign_items_batch payload must include "target_id"');
  }
  const item_ids = assertValidItemIdList(
    value.item_ids,
    operation,
    'item_ids',
    invalidArgument,
  );
  if (item_ids.length === 0) {
    invalidArgument(operation, 'item_ids must contain at least one item id');
  }
  assertValidTargetId(value.target_id, operation);
  return {
    item_ids,
    target_id: value.target_id === null ? null : value.target_id.trim(),
  };
}

export function validateAssignItemsBatchResult(
  value: unknown,
  operation: string,
): AssignItemsBatchResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'assign_items_batch response must be an object');
  }
  if (
    value.target_id !== null &&
    (typeof value.target_id !== 'string' || value.target_id.trim().length === 0)
  ) {
    invalidResponse(
      operation,
      'assign_items_batch response.target_id must be a non-empty string or null',
    );
  }
  const updated_ids = assertValidItemIdList(
    value.updated_ids,
    operation,
    'updated_ids',
    invalidResponse,
  );
  if (
    typeof value.updated_count !== 'number' ||
    !Number.isInteger(value.updated_count) ||
    value.updated_count < 0
  ) {
    invalidResponse(
      operation,
      'assign_items_batch response.updated_count must be a non-negative integer',
    );
  }
  const skipped_ids = assertValidItemIdList(
    value.skipped_ids,
    operation,
    'skipped_ids',
    invalidResponse,
  );
  const snapshot = validateWorkspace(value.snapshot, operation);
  return {
    target_id: value.target_id === null ? null : value.target_id.trim(),
    updated_ids,
    updated_count: value.updated_count,
    skipped_ids,
    snapshot,
  };
}

function parseAutoClassifyRule(
  value: unknown,
  operation: string,
  index: number,
  fail: (op: string, message: string) => never,
  strictKeys: boolean,
): AutoClassifyRule {
  if (!isRecord(value)) {
    fail(operation, `rules[${index}] must be an object`);
  }
  if (strictKeys) {
    for (const key of Object.keys(value)) {
      if (!ALLOWED_AUTO_RULE_KEYS.has(key)) {
        fail(operation, `rules[${index}] contains unsupported field "${key}"`);
      }
    }
  }
  if (typeof value.id !== 'string' || value.id.trim().length === 0) {
    fail(operation, `rules[${index}].id must be a non-empty string`);
  }
  const id = value.id.trim();
  if (id.length > MAX_AUTO_RULE_ID_LEN || CONTROL_CHAR_PATTERN.test(id)) {
    fail(operation, `rules[${index}].id is invalid`);
  }
  if (typeof value.name !== 'string' || value.name.trim().length === 0) {
    fail(operation, `rules[${index}].name must be a non-empty string`);
  }
  const name = value.name.trim();
  if (name.length > MAX_AUTO_RULE_NAME_LEN || CONTROL_CHAR_PATTERN.test(name)) {
    fail(
      operation,
      `rules[${index}].name must be 1..${MAX_AUTO_RULE_NAME_LEN} characters without control characters`,
    );
  }
  if (typeof value.enabled !== 'boolean') {
    fail(operation, `rules[${index}].enabled must be a boolean`);
  }
  if (typeof value.targetId !== 'string' || value.targetId.trim().length === 0) {
    fail(operation, `rules[${index}].targetId must be a non-empty string`);
  }
  const targetId = value.targetId.trim();
  if (!Array.isArray(value.extensions)) {
    fail(operation, `rules[${index}].extensions must be an array`);
  }
  if (value.extensions.length > MAX_AUTO_RULE_EXTENSIONS_COUNT) {
    fail(
      operation,
      `rules[${index}].extensions cannot exceed ${MAX_AUTO_RULE_EXTENSIONS_COUNT} entries`,
    );
  }
  const extensions: string[] = [];
  const extSeen = new Set<string>();
  for (let i = 0; i < value.extensions.length; i++) {
    const raw = value.extensions[i];
    if (typeof raw !== 'string') {
      fail(operation, `rules[${index}].extensions[${i}] must be a string`);
    }
    const stripped = raw.trim().toLowerCase().replace(/^\.+/, '');
    if (
      !stripped ||
      stripped.length > MAX_AUTO_RULE_EXT_LEN ||
      AUTO_RULE_EXT_INVALID_CHARS.test(stripped) ||
      CONTROL_CHAR_PATTERN.test(stripped)
    ) {
      fail(operation, `rules[${index}].extensions[${i}] is not a valid file extension`);
    }
    const normalized = `.${stripped}`;
    if (!extSeen.has(normalized)) {
      extSeen.add(normalized);
      extensions.push(normalized);
    }
  }
  if (!Array.isArray(value.keywords)) {
    fail(operation, `rules[${index}].keywords must be an array`);
  }
  if (value.keywords.length > MAX_AUTO_RULE_KEYWORDS_COUNT) {
    fail(
      operation,
      `rules[${index}].keywords cannot exceed ${MAX_AUTO_RULE_KEYWORDS_COUNT} entries`,
    );
  }
  const keywords: string[] = [];
  const kwSeen = new Set<string>();
  for (let i = 0; i < value.keywords.length; i++) {
    const raw = value.keywords[i];
    if (typeof raw !== 'string') {
      fail(operation, `rules[${index}].keywords[${i}] must be a string`);
    }
    const trimmed = raw.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > MAX_AUTO_RULE_KEYWORD_LEN ||
      CONTROL_CHAR_PATTERN.test(trimmed)
    ) {
      fail(operation, `rules[${index}].keywords[${i}] is not a valid keyword`);
    }
    const key = trimmed.toLowerCase();
    if (!kwSeen.has(key)) {
      kwSeen.add(key);
      keywords.push(trimmed);
    }
  }
  if (extensions.length === 0 && keywords.length === 0) {
    fail(
      operation,
      `rules[${index}] must specify at least one extension or keyword`,
    );
  }
  if (
    typeof value.matchMode !== 'string' ||
    !VALID_AUTO_RULE_MATCH_MODES.has(value.matchMode as AutoRuleMatchMode)
  ) {
    fail(operation, `rules[${index}].matchMode must be "any" or "all"`);
  }
  return {
    id,
    name,
    enabled: value.enabled,
    targetId,
    extensions,
    keywords,
    matchMode: value.matchMode as AutoRuleMatchMode,
  };
}

function parseAutoRuleList(
  value: unknown,
  operation: string,
  fail: (op: string, message: string) => never,
  strictKeys: boolean,
): AutoClassifyRule[] {
  if (!Array.isArray(value)) {
    fail(operation, 'rules must be an array');
  }
  if (value.length > MAX_AUTO_RULES_COUNT) {
    fail(operation, `rules cannot exceed ${MAX_AUTO_RULES_COUNT} entries`);
  }
  const seenIds = new Set<string>();
  const rules: AutoClassifyRule[] = [];
  for (let i = 0; i < value.length; i++) {
    const rule = parseAutoClassifyRule(value[i], operation, i, fail, strictKeys);
    if (seenIds.has(rule.id)) {
      fail(operation, `rules contains duplicate id "${rule.id}"`);
    }
    seenIds.add(rule.id);
    rules.push(rule);
  }
  return rules;
}

export function assertValidSaveAutoRulesPayload(
  value: unknown,
  operation: string,
): SaveAutoRulesPayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'save_auto_rules payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_SAVE_AUTO_RULES_KEYS.has(key)) {
      invalidArgument(operation, `save_auto_rules payload contains unsupported field "${key}"`);
    }
  }
  const rules = parseAutoRuleList(value.rules, operation, invalidArgument, true);
  const result: SaveAutoRulesPayload = { rules };
  if (value.autoApplyOnNew !== undefined) {
    if (typeof value.autoApplyOnNew !== 'boolean') {
      invalidArgument(operation, 'save_auto_rules.autoApplyOnNew must be a strict boolean');
    }
    result.autoApplyOnNew = value.autoApplyOnNew;
  }
  return result;
}

export function validateAutoRulesConfig(
  value: unknown,
  operation: string,
): AutoRulesConfig {
  if (!isRecord(value)) {
    invalidResponse(operation, `${operation} response must be an object`);
  }
  if (value.version !== 1) {
    invalidResponse(operation, `${operation} response.version must be 1`);
  }
  if (typeof value.autoApplyOnNew !== 'boolean') {
    invalidResponse(operation, `${operation} response.autoApplyOnNew must be a boolean`);
  }
  const rules = parseAutoRuleList(value.rules, operation, invalidResponse, false);
  const maxRules = value.maxRules === undefined ? 64 : value.maxRules;
  if (maxRules !== 64) {
    invalidResponse(operation, `${operation} response.maxRules must be 64`);
  }
  return {
    version: 1,
    autoApplyOnNew: value.autoApplyOnNew,
    rules,
    maxRules: 64,
  };
}

export function validateSaveAutoRulesResponse(
  value: unknown,
  operation: string,
): AutoRulesConfig {
  if (isRecord(value) && value.version === undefined && isRecord(value.config)) {
    const config = validateAutoRulesConfig(value.config, operation);
    if (value.suggestions !== undefined) {
      if (!Array.isArray(value.suggestions)) {
        invalidResponse(operation, `${operation} response.suggestions must be an array`);
      }
      value.suggestions.forEach((entry, idx) =>
        validateAutoClassifySuggestion(entry, operation, idx),
      );
    }
    if (value.totalUnassigned !== undefined) {
      if (
        typeof value.totalUnassigned !== 'number' ||
        !Number.isInteger(value.totalUnassigned) ||
        value.totalUnassigned < 0
      ) {
        invalidResponse(
          operation,
          `${operation} response.totalUnassigned must be a non-negative integer`,
        );
      }
    }
    if (value.matchedCount !== undefined) {
      if (
        typeof value.matchedCount !== 'number' ||
        !Number.isInteger(value.matchedCount) ||
        value.matchedCount < 0
      ) {
        invalidResponse(
          operation,
          `${operation} response.matchedCount must be a non-negative integer`,
        );
      }
    }
    return config;
  }
  return validateAutoRulesConfig(value, operation);
}

export function assertValidPreviewAutoClassifyPayload(
  value: unknown,
  operation: string,
): PreviewAutoClassifyPayload {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    invalidArgument(operation, 'preview_auto_classify payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_PREVIEW_AUTO_CLASSIFY_KEYS.has(key)) {
      invalidArgument(
        operation,
        `preview_auto_classify payload contains unsupported field "${key}"`,
      );
    }
  }
  if (value.rules === undefined) {
    return {};
  }
  return {
    rules: parseAutoRuleList(value.rules, operation, invalidArgument, true),
  };
}

function validateAutoClassifySuggestion(
  value: unknown,
  operation: string,
  index: number,
): AutoClassifySuggestion {
  if (!isRecord(value)) {
    invalidResponse(operation, `suggestions[${index}] must be an object`);
  }
  if (typeof value.itemId !== 'string' || value.itemId.trim().length === 0) {
    invalidResponse(operation, `suggestions[${index}].itemId must be a non-empty string`);
  }
  if (typeof value.ruleId !== 'string' || value.ruleId.trim().length === 0) {
    invalidResponse(operation, `suggestions[${index}].ruleId must be a non-empty string`);
  }
  if (typeof value.ruleName !== 'string') {
    invalidResponse(operation, `suggestions[${index}].ruleName must be a string`);
  }
  if (typeof value.targetId !== 'string' || value.targetId.trim().length === 0) {
    invalidResponse(operation, `suggestions[${index}].targetId must be a non-empty string`);
  }
  if (
    typeof value.matchedBy !== 'string' ||
    !VALID_AUTO_CLASSIFY_MATCHED_BY.has(value.matchedBy as AutoClassifyMatchedBy)
  ) {
    invalidResponse(
      operation,
      `suggestions[${index}].matchedBy must be "extension", "keyword", or "both"`,
    );
  }
  if (typeof value.matchedValue !== 'string') {
    invalidResponse(operation, `suggestions[${index}].matchedValue must be a string`);
  }
  return {
    itemId: value.itemId.trim(),
    ruleId: value.ruleId.trim(),
    ruleName: value.ruleName,
    targetId: value.targetId.trim(),
    matchedBy: value.matchedBy as AutoClassifyMatchedBy,
    matchedValue: value.matchedValue,
  };
}

export function validatePreviewAutoClassifyResult(
  value: unknown,
  operation: string,
): PreviewAutoClassifyResult {
  if (Array.isArray(value)) {
    return {
      suggestions: value.map((entry, idx) =>
        validateAutoClassifySuggestion(entry, operation, idx),
      ),
    };
  }
  if (!isRecord(value) || !Array.isArray(value.suggestions)) {
    invalidResponse(
      operation,
      'preview_auto_classify response must be an array or { suggestions: [...] }',
    );
  }
  const suggestions = value.suggestions.map((entry, idx) =>
    validateAutoClassifySuggestion(entry, operation, idx),
  );
  const result: PreviewAutoClassifyResult = { suggestions };
  if (value.totalUnassigned !== undefined) {
    if (
      typeof value.totalUnassigned !== 'number' ||
      !Number.isInteger(value.totalUnassigned) ||
      value.totalUnassigned < 0
    ) {
      invalidResponse(
        operation,
        'preview_auto_classify response.totalUnassigned must be a non-negative integer',
      );
    }
    result.totalUnassigned = value.totalUnassigned;
  }
  if (value.matchedCount !== undefined) {
    if (
      typeof value.matchedCount !== 'number' ||
      !Number.isInteger(value.matchedCount) ||
      value.matchedCount < 0
    ) {
      invalidResponse(
        operation,
        'preview_auto_classify response.matchedCount must be a non-negative integer',
      );
    }
    result.matchedCount = value.matchedCount;
  }
  return result;
}

export function assertValidApplyAutoClassifyPayload(
  value: unknown,
  operation: string,
): ApplyAutoClassifyPayload {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    invalidArgument(operation, 'apply_auto_classify payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_APPLY_AUTO_CLASSIFY_KEYS.has(key)) {
      invalidArgument(
        operation,
        `apply_auto_classify payload contains unsupported field "${key}"`,
      );
    }
  }
  const result: ApplyAutoClassifyPayload = {};
  if (value.itemIds !== undefined) {
    result.itemIds = assertValidItemIdList(value.itemIds, operation, 'itemIds', invalidArgument);
  }
  if (value.ruleId !== undefined) {
    if (typeof value.ruleId !== 'string' || value.ruleId.trim().length === 0) {
      invalidArgument(operation, 'apply_auto_classify.ruleId must be a non-empty string');
    }
    result.ruleId = value.ruleId.trim();
  }
  return result;
}

export function validateApplyAutoClassifyResult(
  value: unknown,
  operation: string,
): ApplyAutoClassifyResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'apply_auto_classify response must be an object');
  }
  if (
    typeof value.appliedCount !== 'number' ||
    !Number.isInteger(value.appliedCount) ||
    value.appliedCount < 0
  ) {
    invalidResponse(
      operation,
      'apply_auto_classify response.appliedCount must be a non-negative integer',
    );
  }
  const appliedIds = assertValidItemIdList(
    value.appliedIds,
    operation,
    'appliedIds',
    invalidResponse,
  );
  const skippedIds = assertValidItemIdList(
    value.skippedIds,
    operation,
    'skippedIds',
    invalidResponse,
  );
  const snapshot = validateWorkspace(value.snapshot, operation);
  return {
    appliedCount: value.appliedCount,
    appliedIds,
    skippedIds,
    snapshot,
  };
}

function parseConfigBackupSectionList(
  value: unknown,
  operation: string,
  fieldName: string,
  fail: (op: string, message: string) => never,
  allowEmpty: boolean,
): ConfigBackupSection[] {
  if (!Array.isArray(value)) {
    fail(operation, `${fieldName} must be an array`);
  }
  if (!allowEmpty && value.length === 0) {
    fail(operation, `${fieldName} must be a non-empty array`);
  }
  const seen = new Set<ConfigBackupSection>();
  const result: ConfigBackupSection[] = [];
  for (let i = 0; i < value.length; i++) {
    const raw = value[i];
    if (
      typeof raw !== 'string' ||
      !VALID_CONFIG_BACKUP_SECTIONS.has(raw as ConfigBackupSection)
    ) {
      fail(operation, `${fieldName}[${i}] is not a valid ConfigBackupSection`);
    }
    const sec = raw as ConfigBackupSection;
    if (!seen.has(sec)) {
      seen.add(sec);
      result.push(sec);
    }
  }
  return result;
}

function parseWarningsList(
  value: unknown,
  operation: string,
  fieldName: string,
): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    invalidResponse(operation, `${fieldName} must be an array of strings`);
  }
  const warnings: string[] = [];
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'string') {
      invalidResponse(operation, `${fieldName}[${i}] must be a string`);
    }
    const trimmed = (value[i] as string).trim();
    if (trimmed.length > 0) {
      warnings.push(trimmed);
    }
  }
  return warnings;
}

function assertNonNegativeIntField(
  record: Record<string, unknown>,
  field: string,
  operation: string,
  prefix: string,
): number {
  const val = record[field];
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
    invalidResponse(operation, `${prefix}.${field} must be a non-negative integer`);
  }
  return val;
}

export function validateConfigBackupSummary(
  value: unknown,
  operation: string,
): ConfigBackupSummary {
  if (!isRecord(value)) {
    invalidResponse(operation, `${operation} response.summary must be an object`);
  }
  const prefix = `${operation} response.summary`;
  const targetCount = assertNonNegativeIntField(value, 'targetCount', operation, prefix);
  const assignmentCount = assertNonNegativeIntField(value, 'assignmentCount', operation, prefix);
  const pinnedCount = assertNonNegativeIntField(value, 'pinnedCount', operation, prefix);
  const externalCount = assertNonNegativeIntField(value, 'externalCount', operation, prefix);
  const ruleCount = assertNonNegativeIntField(value, 'ruleCount', operation, prefix);
  const launchProfileCount = assertNonNegativeIntField(
    value,
    'launchProfileCount',
    operation,
    prefix,
  );
  const itemMetaCount = assertNonNegativeIntField(value, 'itemMetaCount', operation, prefix);
  const usageStatsCount = assertNonNegativeIntField(value, 'usageStatsCount', operation, prefix);
  if (typeof value.hasAppearance !== 'boolean') {
    invalidResponse(operation, `${prefix}.hasAppearance must be a boolean`);
  }
  if (typeof value.hasHotkey !== 'boolean') {
    invalidResponse(operation, `${prefix}.hasHotkey must be a boolean`);
  }
  return {
    targetCount,
    assignmentCount,
    pinnedCount,
    externalCount,
    ruleCount,
    launchProfileCount,
    itemMetaCount,
    usageStatsCount,
    hasAppearance: value.hasAppearance,
    hasHotkey: value.hasHotkey,
  };
}

export function assertValidExportConfigPayload(
  value: unknown,
  operation: string,
): ExportConfigPayload {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    invalidArgument(operation, 'export_config payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_EXPORT_CONFIG_KEYS.has(key)) {
      invalidArgument(operation, `export_config payload contains unsupported field "${key}"`);
    }
  }
  const sanitized: ExportConfigPayload = {};
  if (value.path !== undefined) {
    if (typeof value.path !== 'string' || value.path.trim().length === 0) {
      invalidArgument(operation, 'export_config.path must be a non-empty string');
    }
    sanitized.path = value.path.trim();
  }
  if (value.includeUsageStats !== undefined) {
    if (typeof value.includeUsageStats !== 'boolean') {
      invalidArgument(operation, 'export_config.includeUsageStats must be a strict boolean');
    }
    sanitized.includeUsageStats = value.includeUsageStats;
  }
  if (value.sections !== undefined) {
    sanitized.sections = parseConfigBackupSectionList(
      value.sections,
      operation,
      'export_config.sections',
      invalidArgument,
      false,
    );
  }
  return sanitized;
}

export function validateExportConfigResult(
  value: unknown,
  operation: string,
): ExportConfigResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'export_config response must be an object');
  }
  if (typeof value.cancelled !== 'boolean') {
    invalidResponse(operation, 'export_config response.cancelled must be a boolean');
  }
  if (value.cancelled) {
    return { cancelled: true };
  }
  if (typeof value.path !== 'string' || value.path.trim().length === 0) {
    invalidResponse(operation, 'export_config response.path must be a non-empty string');
  }
  if (
    typeof value.byteSize !== 'number' ||
    !Number.isInteger(value.byteSize) ||
    value.byteSize < 0
  ) {
    invalidResponse(
      operation,
      'export_config response.byteSize must be a non-negative integer',
    );
  }
  if (typeof value.exportedAt !== 'string' || value.exportedAt.trim().length === 0) {
    invalidResponse(
      operation,
      'export_config response.exportedAt must be a non-empty string',
    );
  }
  const sectionsIncluded = parseConfigBackupSectionList(
    value.sectionsIncluded,
    operation,
    'export_config response.sectionsIncluded',
    invalidResponse,
    true,
  );
  const summary = validateConfigBackupSummary(value.summary, operation);
  return {
    cancelled: false,
    path: value.path.trim(),
    byteSize: value.byteSize,
    exportedAt: value.exportedAt.trim(),
    sectionsIncluded,
    summary,
  };
}

export function assertValidPickImportConfigPayload(
  value: unknown,
  operation: string,
): PickImportConfigPayload {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    invalidArgument(operation, 'pick_import_config payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_PICK_IMPORT_CONFIG_KEYS.has(key)) {
      invalidArgument(
        operation,
        `pick_import_config payload contains unsupported field "${key}"`,
      );
    }
  }
  const sanitized: PickImportConfigPayload = {};
  if (value.path !== undefined) {
    if (typeof value.path !== 'string' || value.path.trim().length === 0) {
      invalidArgument(operation, 'pick_import_config.path must be a non-empty string');
    }
    sanitized.path = value.path.trim();
  }
  return sanitized;
}

export function validatePickImportConfigResult(
  value: unknown,
  operation: string,
): PickImportConfigResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'pick_import_config response must be an object');
  }
  if (typeof value.cancelled !== 'boolean') {
    invalidResponse(operation, 'pick_import_config response.cancelled must be a boolean');
  }
  if (value.cancelled) {
    return { cancelled: true };
  }
  if (typeof value.path !== 'string' || value.path.trim().length === 0) {
    invalidResponse(operation, 'pick_import_config response.path must be a non-empty string');
  }
  let backupVersion: number | string;
  if (
    typeof value.backupVersion === 'number' &&
    Number.isInteger(value.backupVersion) &&
    value.backupVersion >= 1
  ) {
    backupVersion = value.backupVersion;
  } else if (typeof value.backupVersion === 'string' && value.backupVersion.trim().length > 0) {
    backupVersion = value.backupVersion.trim();
  } else {
    invalidResponse(
      operation,
      'pick_import_config response.backupVersion must be a positive integer or non-empty string',
    );
  }
  if (typeof value.appVersion !== 'string') {
    invalidResponse(operation, 'pick_import_config response.appVersion must be a string');
  }
  if (typeof value.exportedAt !== 'string' || value.exportedAt.trim().length === 0) {
    invalidResponse(
      operation,
      'pick_import_config response.exportedAt must be a non-empty string',
    );
  }
  const availableSections = parseConfigBackupSectionList(
    value.availableSections,
    operation,
    'pick_import_config response.availableSections',
    invalidResponse,
    true,
  );
  const summary = validateConfigBackupSummary(value.summary, operation);
  const warnings = parseWarningsList(
    value.warnings,
    operation,
    'pick_import_config response.warnings',
  );
  return {
    cancelled: false,
    path: value.path.trim(),
    backupVersion,
    appVersion: value.appVersion.trim(),
    exportedAt: value.exportedAt.trim(),
    availableSections,
    summary,
    warnings,
  };
}

export function assertValidImportConfigPayload(
  value: unknown,
  operation: string,
): ImportConfigPayload {
  if (!isRecord(value)) {
    invalidArgument(operation, 'import_config payload must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_IMPORT_CONFIG_KEYS.has(key)) {
      invalidArgument(operation, `import_config payload contains unsupported field "${key}"`);
    }
  }
  if (typeof value.path !== 'string' || value.path.trim().length === 0) {
    invalidArgument(operation, 'import_config.path must be a non-empty string');
  }
  const sanitized: ImportConfigPayload = {
    path: value.path.trim(),
  };
  if (value.sections !== undefined) {
    sanitized.sections = parseConfigBackupSectionList(
      value.sections,
      operation,
      'import_config.sections',
      invalidArgument,
      false,
    );
  }
  return sanitized;
}

export function validateImportConfigResult(
  value: unknown,
  operation: string,
): ImportConfigResult {
  if (!isRecord(value)) {
    invalidResponse(operation, 'import_config response must be an object');
  }
  const importedSections = parseConfigBackupSectionList(
    value.importedSections,
    operation,
    'import_config response.importedSections',
    invalidResponse,
    true,
  );
  const skippedSections =
    value.skippedSections === undefined
      ? []
      : parseConfigBackupSectionList(
          value.skippedSections,
          operation,
          'import_config response.skippedSections',
          invalidResponse,
          true,
        );

  let backupPath: string | null = null;
  if (value.backupPath !== undefined && value.backupPath !== null) {
    if (typeof value.backupPath !== 'string') {
      invalidResponse(operation, 'import_config response.backupPath must be a string or null');
    }
    const trimmed = value.backupPath.trim();
    backupPath = trimmed.length > 0 ? trimmed : null;
  }

  const warnings = parseWarningsList(
    value.warnings,
    operation,
    'import_config response.warnings',
  );
  const snapshot = validateWorkspace(value.snapshot, operation);
  const appearance =
    value.appearance === undefined || value.appearance === null
      ? null
      : validateAppearanceSettings(value.appearance, operation);
  const hotkey =
    value.hotkey === undefined || value.hotkey === null
      ? null
      : validateHotkeySettingsState(value.hotkey, operation);
  const autoRules =
    value.autoRules === undefined || value.autoRules === null
      ? null
      : validateAutoRulesConfig(value.autoRules, operation);

  return {
    importedSections,
    skippedSections,
    backupPath,
    warnings,
    snapshot,
    appearance,
    hotkey,
    autoRules,
  };
}
