export type TargetRole = 'main' | 'satellite';

export type Target = {
  id: string;
  name: string;
  role?: TargetRole;
  parentId?: string | null;
  order?: number;
  pinned?: boolean;
  orbitIndex?: number | null;
  orbitRadius?: number | null;
  orbitSpeed?: number | null;
  planetTheme?: string | null;
};

export type TargetPatch = {
  name?: string;
  parentId?: string | null;
  order?: number;
  orbitIndex?: number | null;
  orbitRadius?: number | null;
  orbitSpeed?: number | null;
  planetTheme?: string | null;
};

export type PickMode = 'file' | 'folder';

export type DesktopItemSource = 'user' | 'public' | 'external';

export type DesktopItemKind = 'file' | 'folder' | 'shortcut';

export type DesktopItemCategory = 'app' | 'file' | 'folder' | 'other';

export type DesktopItem = {
  id: string;
  name: string;
  source: DesktopItemSource;
  kind: DesktopItemKind;
  iconUrl: string | null;
  targetId: string | null;
  pinned?: boolean;
  pinOrder?: number;
  missing?: boolean;
  pinyinKeys?: string[];
  /** Optional backend-resolved actual target category (e.g. .lnk -> .exe/UWP => 'app', dir => 'folder', doc => 'file') */
  category?: DesktopItemCategory;
  /** Optional backend-resolved lowercase target extension with leading dot (e.g. '.pdf', '.exe') or null */
  targetExt?: string | null;
};

export type Workspace = {
  items: DesktopItem[];
  targets: Target[];
  schemaVersion?: 1 | 2;
};

export type AppErrorCode =
  | 'NOT_READY'
  | 'INVALID_ARGUMENT'
  | 'ITEM_NOT_FOUND'
  | 'TARGET_NOT_FOUND'
  | 'ACCESS_DENIED'
  | 'IO_ERROR'
  | 'LAUNCH_FAILED'
  | 'INTERNAL'
  | 'TARGET_LIMIT_EXCEEDED'
  | 'TARGET_PROTECTED'
  | 'DUPLICATE_ITEM'
  | 'UNSUPPORTED_FILE'
  | 'UNSUPPORTED'
  | 'NOT_FOUND'
  | 'BUSY'
  | 'INVALID_BACKUP'
  | 'BACKUP_TOO_LARGE';

export type AppError = {
  code: AppErrorCode;
  message: string;
};

export type DesktopChanged = null | Record<string, unknown>;

export type WindowVisibilityChanged = {
  visible: boolean;
};

export type UnlistenFn = () => void;

export type NativeAdapterErrorCode =
  | AppErrorCode
  | 'PYWEBVIEW_UNAVAILABLE'
  | 'BRIDGE_ERROR'
  | 'INVALID_RESPONSE';

export type NativeErrorSource = 'backend' | 'adapter';

export type PyWebviewSuccessEnvelope<T> = {
  ok: true;
  data: T;
};

export type PyWebviewErrorEnvelope = {
  ok: false;
  error: {
    code: string;
    message: string;
  };
};

export type PyWebviewEnvelope<T> =
  | PyWebviewSuccessEnvelope<T>
  | PyWebviewErrorEnvelope;

export type PinKind = 'item' | 'target';

export type AppearanceTheme = 'deep_space' | 'aurora' | 'nebula' | 'amber';

export type AppearanceSettings = {
  theme: AppearanceTheme;
  accent: string | null;
  stardust_density: number;
  soft_motion: boolean;
};

export type AutostartStatus = {
  enabled: boolean;
  supported: boolean;
  conflict: boolean;
  error: string | null;
};

export type SettingsSnapshot = {
  appearance: AppearanceSettings;
  autostart: AutostartStatus;
};

export type HotkeyStatus = 'active' | 'disabled' | 'conflict' | 'error';

export type HotkeySettingsPayload = {
  enabled: boolean;
  accelerator: string;
  focus_search: boolean;
};

export type HotkeySettingsState = {
  enabled: boolean;
  accelerator: string;
  focus_search: boolean;
  registered: boolean;
  status: HotkeyStatus;
  error: string | null;
  default_accelerator: string;
};

export type HideToTrayResult = {
  ok: boolean;
};

export type HotkeyShowEventDetail = {
  focusSearch?: boolean;
};

export type LaunchProfileEntry = {
  item_ids: string[];
  delay_ms: number;
};

export type LaunchProfilesState = {
  version: number;
  default_delay_ms: number;
  targets: Record<string, LaunchProfileEntry>;
};

export type SetLaunchProfilePayload = {
  target_id: string;
  item_ids: string[] | null;
  delay_ms?: number;
};

export type SetLaunchProfileResult = {
  target_id: string;
  configured: boolean;
  item_ids: string[] | null;
  delay_ms: number;
  profiles: LaunchProfilesState;
};

export type LaunchTargetGroupPayload = {
  target_id: string;
  item_ids?: string[];
  delay_ms?: number;
};

export type LaunchGroupItemStatus = 'launched' | 'skipped_missing' | 'failed';

export type LaunchGroupItemResult = {
  id: string;
  name: string;
  status: LaunchGroupItemStatus;
  error: string | null;
};

export type LaunchGroupResult = {
  target_id: string;
  total: number;
  launched: number;
  skipped_missing: number;
  failed: number;
  results: LaunchGroupItemResult[];
};

export type ItemMetaEntry = {
  alias: string;
  note: string;
};

export type ItemMetaState = {
  version: number;
  items: Record<string, ItemMetaEntry>;
};

export type SetItemMetaPayload = {
  item_id: string;
  alias: string;
  note: string;
};

export type SetItemMetaResult = {
  item_id: string;
  alias: string;
  note: string;
  items: Record<string, ItemMetaEntry>;
};

export type RevealItemInExplorerResult = {
  path: string;
};

export type OpenItemAsAdminResult = {
  ok: boolean;
  cancelled: boolean;
};

export type CopyItemPathResult = {
  path: string;
  copied: boolean;
};

export type RelocateMissingItemPayload = {
  item_id: string;
  new_path?: string;
};

export type RelocateMissingItemResult = {
  cancelled: boolean;
  item_id?: string;
  path?: string;
  snapshot?: Workspace;
};

export type CleanupMissingItemsPayload = {
  item_ids?: string[];
};

export type CleanupMissingItemsResult = {
  removed_ids: string[];
  removed_count: number;
  skipped_ids: string[];
  snapshot?: Workspace;
};

export type UsageSortMode = 'default' | 'most_used' | 'recent';

export type UsageStatEntry = {
  launch_count: number;
  last_opened_at: number;
};

export type UsageStatsState = {
  version: number;
  sort_mode: UsageSortMode;
  items: Record<string, UsageStatEntry>;
};

export type SetSortModePayload = {
  sort_mode: UsageSortMode;
};

export type ClearUsageStatsPayload = {
  item_id?: string;
};

export type AssignItemsBatchPayload = {
  item_ids: string[];
  target_id: string | null;
};

export type AssignItemsBatchResult = {
  target_id: string | null;
  updated_ids: string[];
  updated_count: number;
  skipped_ids: string[];
  snapshot: Workspace;
};

export type AutoRuleMatchMode = 'any' | 'all';

export type AutoClassifyRule = {
  id: string;
  name: string;
  enabled: boolean;
  targetId: string;
  extensions: string[];
  keywords: string[];
  matchMode: AutoRuleMatchMode;
};

export type AutoRulesConfig = {
  version: 1;
  autoApplyOnNew: boolean;
  rules: AutoClassifyRule[];
  maxRules: 64;
};

export type AutoClassifyMatchedBy = 'extension' | 'keyword' | 'both';

export type AutoClassifySuggestion = {
  itemId: string;
  ruleId: string;
  ruleName: string;
  targetId: string;
  matchedBy: AutoClassifyMatchedBy;
  matchedValue: string;
};

export type SaveAutoRulesPayload = {
  autoApplyOnNew?: boolean;
  rules: AutoClassifyRule[];
};

export type PreviewAutoClassifyPayload = {
  rules?: AutoClassifyRule[];
};

export type PreviewAutoClassifyResult = {
  suggestions: AutoClassifySuggestion[];
  totalUnassigned?: number;
  matchedCount?: number;
};

export type SaveAutoRulesResult = {
  config: AutoRulesConfig;
  suggestions?: AutoClassifySuggestion[];
  totalUnassigned?: number;
  matchedCount?: number;
};

export type ApplyAutoClassifyPayload = {
  itemIds?: string[];
  ruleId?: string;
};

export type ApplyAutoClassifyResult = {
  appliedCount: number;
  appliedIds: string[];
  skippedIds: string[];
  snapshot: Workspace;
};

export type ConfigBackupSection =
  | 'workspace'
  | 'appearance'
  | 'hotkey'
  | 'launchProfiles'
  | 'itemMeta'
  | 'autoRules'
  | 'usageStats';

export type ConfigBackupSummary = {
  targetCount: number;
  assignmentCount: number;
  pinnedCount: number;
  externalCount: number;
  ruleCount: number;
  launchProfileCount: number;
  itemMetaCount: number;
  usageStatsCount: number;
  hasAppearance: boolean;
  hasHotkey: boolean;
};

export type ExportConfigPayload = {
  path?: string;
  includeUsageStats?: boolean;
  sections?: ConfigBackupSection[];
};

export type ExportConfigCancelledResult = {
  cancelled: true;
};

export type ExportConfigSuccessResult = {
  cancelled: false;
  path: string;
  byteSize: number;
  exportedAt: string;
  sectionsIncluded: ConfigBackupSection[];
  summary: ConfigBackupSummary;
};

export type ExportConfigResult = ExportConfigCancelledResult | ExportConfigSuccessResult;

export type PickImportConfigPayload = {
  path?: string;
};

export type PickImportConfigCancelledResult = {
  cancelled: true;
};

export type PickImportConfigSuccessResult = {
  cancelled: false;
  path: string;
  backupVersion: number | string;
  appVersion: string;
  exportedAt: string;
  availableSections: ConfigBackupSection[];
  summary: ConfigBackupSummary;
  warnings: string[];
};

export type PickImportConfigResult =
  | PickImportConfigCancelledResult
  | PickImportConfigSuccessResult;

export type ImportConfigPayload = {
  path: string;
  sections?: ConfigBackupSection[];
};

export type ImportConfigResult = {
  importedSections: ConfigBackupSection[];
  skippedSections: ConfigBackupSection[];
  backupPath: string | null;
  warnings: string[];
  snapshot: Workspace;
  appearance: AppearanceSettings | null;
  hotkey: HotkeySettingsState | null;
  autoRules: AutoRulesConfig | null;
};

export type PyWebviewApi = {
  get_workspace: () => Promise<unknown> | unknown;
  assign_item: (itemId: string, targetId: string | null) => Promise<unknown> | unknown;
  assign_items_batch: (payload: AssignItemsBatchPayload) => Promise<unknown> | unknown;
  launch_item: (itemId: string) => Promise<unknown> | unknown;
  create_target: (
    name: string,
    role: TargetRole,
    parentId?: string | null,
  ) => Promise<unknown> | unknown;
  update_target: (targetId: string, patch: TargetPatch) => Promise<unknown> | unknown;
  delete_target: (
    targetId: string,
    reassignToTargetId: string | null,
  ) => Promise<unknown> | unknown;
  reorder_targets: (orderedIds: string[]) => Promise<unknown> | unknown;
  set_pinned: (kind: PinKind, id: string, pinned: boolean) => Promise<unknown> | unknown;
  pick_external_items: (
    targetId: string | null,
    mode?: PickMode,
  ) => Promise<unknown> | unknown;
  remove_external_item: (itemId: string) => Promise<unknown> | unknown;
  commit_external_drop: (nonce: string, targetId: string) => Promise<unknown> | unknown;
  get_settings: () => Promise<unknown> | unknown;
  set_autostart: (enabled: boolean) => Promise<unknown> | unknown;
  save_appearance: (appearance: AppearanceSettings) => Promise<unknown> | unknown;
  reset_appearance: () => Promise<unknown> | unknown;
  get_hotkey_settings: () => Promise<unknown> | unknown;
  set_hotkey_settings: (payload: HotkeySettingsPayload) => Promise<unknown> | unknown;
  hide_to_tray: () => Promise<unknown> | unknown;
  get_launch_profiles: () => Promise<unknown> | unknown;
  set_launch_profile: (payload: SetLaunchProfilePayload) => Promise<unknown> | unknown;
  launch_target_group: (payload: LaunchTargetGroupPayload) => Promise<unknown> | unknown;
  get_item_meta: () => Promise<unknown> | unknown;
  set_item_meta: (payload: SetItemMetaPayload) => Promise<unknown> | unknown;
  reveal_item_in_explorer: (itemId: string) => Promise<unknown> | unknown;
  open_item_as_admin: (itemId: string) => Promise<unknown> | unknown;
  copy_item_path: (itemId: string) => Promise<unknown> | unknown;
  relocate_missing_item: (payload: RelocateMissingItemPayload) => Promise<unknown> | unknown;
  cleanup_missing_items: (payload?: CleanupMissingItemsPayload) => Promise<unknown> | unknown;
  get_usage_stats: () => Promise<unknown> | unknown;
  set_sort_mode: (payload: SetSortModePayload) => Promise<unknown> | unknown;
  clear_usage_stats: (payload?: ClearUsageStatsPayload) => Promise<unknown> | unknown;
  get_auto_rules: () => Promise<unknown> | unknown;
  save_auto_rules: (payload: SaveAutoRulesPayload) => Promise<unknown> | unknown;
  preview_auto_classify: (payload?: PreviewAutoClassifyPayload) => Promise<unknown> | unknown;
  apply_auto_classify: (payload?: ApplyAutoClassifyPayload) => Promise<unknown> | unknown;
  export_config: (payload?: ExportConfigPayload) => Promise<unknown> | unknown;
  pick_import_config: (payload?: PickImportConfigPayload) => Promise<unknown> | unknown;
  import_config: (payload: ImportConfigPayload) => Promise<unknown> | unknown;
};

export type PyWebviewNamespace = {
  api?: Partial<PyWebviewApi>;
};

export const NATIVE_COMMANDS = {
  GET_WORKSPACE: 'get_workspace',
  ASSIGN_ITEM: 'assign_item',
  ASSIGN_ITEMS_BATCH: 'assign_items_batch',
  LAUNCH_ITEM: 'launch_item',
  CREATE_TARGET: 'create_target',
  UPDATE_TARGET: 'update_target',
  DELETE_TARGET: 'delete_target',
  REORDER_TARGETS: 'reorder_targets',
  SET_PINNED: 'set_pinned',
  PICK_EXTERNAL_ITEMS: 'pick_external_items',
  REMOVE_EXTERNAL_ITEM: 'remove_external_item',
  COMMIT_EXTERNAL_DROP: 'commit_external_drop',
  GET_SETTINGS: 'get_settings',
  SET_AUTOSTART: 'set_autostart',
  SAVE_APPEARANCE: 'save_appearance',
  RESET_APPEARANCE: 'reset_appearance',
  GET_HOTKEY_SETTINGS: 'get_hotkey_settings',
  SET_HOTKEY_SETTINGS: 'set_hotkey_settings',
  HIDE_TO_TRAY: 'hide_to_tray',
  GET_LAUNCH_PROFILES: 'get_launch_profiles',
  SET_LAUNCH_PROFILE: 'set_launch_profile',
  LAUNCH_TARGET_GROUP: 'launch_target_group',
  GET_ITEM_META: 'get_item_meta',
  SET_ITEM_META: 'set_item_meta',
  REVEAL_ITEM_IN_EXPLORER: 'reveal_item_in_explorer',
  OPEN_ITEM_AS_ADMIN: 'open_item_as_admin',
  COPY_ITEM_PATH: 'copy_item_path',
  RELOCATE_MISSING_ITEM: 'relocate_missing_item',
  CLEANUP_MISSING_ITEMS: 'cleanup_missing_items',
  GET_USAGE_STATS: 'get_usage_stats',
  SET_SORT_MODE: 'set_sort_mode',
  CLEAR_USAGE_STATS: 'clear_usage_stats',
  GET_AUTO_RULES: 'get_auto_rules',
  SAVE_AUTO_RULES: 'save_auto_rules',
  PREVIEW_AUTO_CLASSIFY: 'preview_auto_classify',
  APPLY_AUTO_CLASSIFY: 'apply_auto_classify',
  EXPORT_CONFIG: 'export_config',
  PICK_IMPORT_CONFIG: 'pick_import_config',
  IMPORT_CONFIG: 'import_config',
} as const;

export const NATIVE_EVENTS = {
  DESKTOP_CHANGED: 'desktop-changed',
  WINDOW_VISIBILITY_CHANGED: 'window-visibility-changed',
  HOTKEY_SHOW: 'ub:hotkey-show',
} as const;

export const PYWEBVIEW_READY_EVENT = 'pywebviewready' as const;

export const APP_ERROR_CODES: ReadonlySet<AppErrorCode> = new Set<AppErrorCode>([
  'NOT_READY',
  'INVALID_ARGUMENT',
  'ITEM_NOT_FOUND',
  'TARGET_NOT_FOUND',
  'ACCESS_DENIED',
  'IO_ERROR',
  'LAUNCH_FAILED',
  'INTERNAL',
  'TARGET_LIMIT_EXCEEDED',
  'TARGET_PROTECTED',
  'DUPLICATE_ITEM',
  'UNSUPPORTED_FILE',
  'UNSUPPORTED',
  'NOT_FOUND',
  'BUSY',
  'INVALID_BACKUP',
  'BACKUP_TOO_LARGE',
]);
