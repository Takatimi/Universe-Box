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

export type PyWebviewApi = {
  get_workspace: () => Promise<unknown> | unknown;
  assign_item: (itemId: string, targetId: string | null) => Promise<unknown> | unknown;
  launch_item: (itemId: string) => Promise<unknown> | unknown;
};

export type PyWebviewNamespace = {
  api?: Partial<PyWebviewApi>;
};

export const NATIVE_COMMANDS = {
  GET_WORKSPACE: 'get_workspace',
  ASSIGN_ITEM: 'assign_item',
  LAUNCH_ITEM: 'launch_item',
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
]);
