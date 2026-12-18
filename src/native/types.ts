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
  | 'UNSUPPORTED_FILE';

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

export type PyWebviewApi = {
  get_workspace: () => Promise<unknown> | unknown;
  assign_item: (itemId: string, targetId: string | null) => Promise<unknown> | unknown;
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
};

export type PyWebviewNamespace = {
  api?: Partial<PyWebviewApi>;
};

export const NATIVE_COMMANDS = {
  GET_WORKSPACE: 'get_workspace',
  ASSIGN_ITEM: 'assign_item',
  LAUNCH_ITEM: 'launch_item',
  CREATE_TARGET: 'create_target',
  UPDATE_TARGET: 'update_target',
  DELETE_TARGET: 'delete_target',
  REORDER_TARGETS: 'reorder_targets',
  SET_PINNED: 'set_pinned',
  PICK_EXTERNAL_ITEMS: 'pick_external_items',
  REMOVE_EXTERNAL_ITEM: 'remove_external_item',
} as const;

export const NATIVE_EVENTS = {
  DESKTOP_CHANGED: 'desktop-changed',
  WINDOW_VISIBILITY_CHANGED: 'window-visibility-changed',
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
]);
