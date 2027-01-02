import { getBrowserWindow, NativeAdapterError } from './errors';
import {
  PYWEBVIEW_READY_EVENT,
  type PyWebviewApi,
  type PyWebviewNamespace,
} from './types';

export const DEFAULT_PYWEBVIEW_READY_TIMEOUT_MS = 5000;

let pendingReadyPromise: Promise<Partial<PyWebviewApi>> | null = null;

function getReadyApi(
  win: Window & { pywebview?: PyWebviewNamespace },
): Partial<PyWebviewApi> | null {
  const api = win.pywebview?.api;
  if (typeof api !== 'object' || api === null) {
    return null;
  }

  if (
    typeof api.get_workspace === 'function' ||
    typeof api.assign_item === 'function' ||
    typeof api.assign_items_batch === 'function' ||
    typeof api.launch_item === 'function' ||
    typeof api.get_settings === 'function' ||
    typeof api.get_hotkey_settings === 'function' ||
    typeof api.set_hotkey_settings === 'function' ||
    typeof api.hide_to_tray === 'function' ||
    typeof api.get_launch_profiles === 'function' ||
    typeof api.set_launch_profile === 'function' ||
    typeof api.launch_target_group === 'function' ||
    typeof api.get_item_meta === 'function' ||
    typeof api.set_item_meta === 'function' ||
    typeof api.reveal_item_in_explorer === 'function' ||
    typeof api.open_item_as_admin === 'function' ||
    typeof api.copy_item_path === 'function' ||
    typeof api.relocate_missing_item === 'function' ||
    typeof api.cleanup_missing_items === 'function' ||
    typeof api.get_usage_stats === 'function' ||
    typeof api.set_sort_mode === 'function' ||
    typeof api.clear_usage_stats === 'function' ||
    typeof api.get_auto_rules === 'function' ||
    typeof api.save_auto_rules === 'function' ||
    typeof api.preview_auto_classify === 'function' ||
    typeof api.apply_auto_classify === 'function' ||
    typeof api.export_config === 'function' ||
    typeof api.pick_import_config === 'function' ||
    typeof api.import_config === 'function'
  ) {
    return api;
  }

  return null;
}

export function waitForPyWebviewApi(
  operation: string,
  timeoutMs: number = DEFAULT_PYWEBVIEW_READY_TIMEOUT_MS,
): Promise<Partial<PyWebviewApi>> {
  const win = getBrowserWindow();
  if (!win) {
    return Promise.reject(
      new NativeAdapterError({
        code: 'PYWEBVIEW_UNAVAILABLE',
        message: `Browser window is not available for "${operation}"`,
        source: 'adapter',
        operation,
      }),
    );
  }

  const immediateApi = getReadyApi(win);
  if (immediateApi !== null) {
    return Promise.resolve(immediateApi);
  }

  if (
    typeof win.addEventListener !== 'function' ||
    typeof win.removeEventListener !== 'function'
  ) {
    return Promise.reject(
      new NativeAdapterError({
        code: 'PYWEBVIEW_UNAVAILABLE',
        message: `pywebview bridge is not available for "${operation}"`,
        source: 'adapter',
        operation,
      }),
    );
  }

  if (pendingReadyPromise !== null) {
    return pendingReadyPromise;
  }

  pendingReadyPromise = new Promise<Partial<PyWebviewApi>>((resolve, reject) => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      try {
        win.removeEventListener(PYWEBVIEW_READY_EVENT, onReady);
      } catch {
        // Ignore teardown errors when removing ready listener.
      }
      pendingReadyPromise = null;
    };

    const onReady = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();

      const readyApi = getReadyApi(win);
      if (readyApi !== null) {
        resolve(readyApi);
        return;
      }

      reject(
        new NativeAdapterError({
          code: 'PYWEBVIEW_UNAVAILABLE',
          message: `pywebviewready fired but window.pywebview.api is missing for "${operation}"`,
          source: 'adapter',
          operation,
        }),
      );
    };

    win.addEventListener(PYWEBVIEW_READY_EVENT, onReady);

    // Re-check immediately after registering the listener to avoid missing a synchronous attach.
    const postSubscribeApi = getReadyApi(win);
    if (postSubscribeApi !== null) {
      settled = true;
      cleanup();
      resolve(postSubscribeApi);
      return;
    }

    timerId = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();

      const lateApi = getReadyApi(win);
      if (lateApi !== null) {
        resolve(lateApi);
        return;
      }

      reject(
        new NativeAdapterError({
          code: 'PYWEBVIEW_UNAVAILABLE',
          message: `Timed out waiting for pywebviewready (${timeoutMs}ms) during "${operation}"`,
          source: 'adapter',
          operation,
        }),
      );
    }, timeoutMs);
  });

  return pendingReadyPromise;
}
