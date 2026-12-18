export type Target = {
  id: string;
  name: string;
};

export type DesktopItemSource = 'user' | 'public';

export type DesktopItemKind = 'file' | 'folder' | 'shortcut';

export type DesktopItem = {
  id: string;
  name: string;
  source: DesktopItemSource;
  kind: DesktopItemKind;
  iconUrl: string | null;
  targetId: string | null;
};

export type Workspace = {
  items: DesktopItem[];
  targets: Target[];
};

export type AppErrorCode =
  | 'NOT_READY'
  | 'INVALID_ARGUMENT'
  | 'ITEM_NOT_FOUND'
  | 'TARGET_NOT_FOUND'
  | 'ACCESS_DENIED'
  | 'IO_ERROR'
  | 'LAUNCH_FAILED'
  | 'INTERNAL';

export type AppError = {
  code: AppErrorCode;
  message: string;
};

export type DesktopChanged = null;

export type WindowVisibilityChanged = {
  visible: boolean;
};

export type UnlistenFn = () => void;

export type NativeAdapterErrorCode =
  | AppErrorCode
  | 'TAURI_UNAVAILABLE'
  | 'BRIDGE_ERROR'
  | 'INVALID_RESPONSE';

export type NativeErrorSource = 'backend' | 'adapter';

export const TAURI_COMMANDS = {
  GET_WORKSPACE: 'get_workspace',
  ASSIGN_ITEM: 'assign_item',
  LAUNCH_ITEM: 'launch_item',
} as const;

export const TAURI_EVENTS = {
  DESKTOP_CHANGED: 'desktop-changed',
  WINDOW_VISIBILITY_CHANGED: 'window-visibility-changed',
} as const;

export const APP_ERROR_CODES: ReadonlySet<AppErrorCode> = new Set<AppErrorCode>([
  'NOT_READY',
  'INVALID_ARGUMENT',
  'ITEM_NOT_FOUND',
  'TARGET_NOT_FOUND',
  'ACCESS_DENIED',
  'IO_ERROR',
  'LAUNCH_FAILED',
  'INTERNAL',
]);
