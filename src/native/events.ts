import { getBrowserWindow, NativeAdapterError } from './errors';
import { NATIVE_EVENTS, type UnlistenFn } from './types';
import { assertCallback, isWindowVisibilityChangedPayload } from './validators';

function extractCustomEventDetail(event: Event): unknown {
  if ('detail' in event) {
    return (event as CustomEvent<unknown>).detail;
  }
  return null;
}

function subscribeWindowCustomEvent(
  eventName: string,
  handler: (detail: unknown) => void,
): Promise<UnlistenFn> {
  const win = getBrowserWindow();
  if (
    !win ||
    typeof win.addEventListener !== 'function' ||
    typeof win.removeEventListener !== 'function'
  ) {
    return Promise.reject(
      new NativeAdapterError({
        code: 'PYWEBVIEW_UNAVAILABLE',
        message: `Browser window event target is not available for "${eventName}"`,
        source: 'adapter',
        operation: eventName,
      }),
    );
  }

  let disposed = false;

  const listener: EventListener = (event: Event) => {
    if (disposed) {
      return;
    }
    handler(extractCustomEventDetail(event));
  };

  win.addEventListener(eventName, listener);

  const unlisten: UnlistenFn = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    try {
      win.removeEventListener(eventName, listener);
    } catch {
      // Suppress teardown errors so unmount cleanup remains safe and idempotent.
    }
  };

  return Promise.resolve(unlisten);
}

export async function onDesktopChanged(callback: () => void): Promise<UnlistenFn> {
  const eventName = NATIVE_EVENTS.DESKTOP_CHANGED;
  assertCallback(callback, eventName);

  return subscribeWindowCustomEvent(eventName, (detail) => {
    if (
      detail !== null &&
      detail !== undefined &&
      (typeof detail !== 'object' || Array.isArray(detail))
    ) {
      return;
    }
    callback();
  });
}

export async function onWindowVisibilityChanged(
  callback: (visible: boolean) => void,
): Promise<UnlistenFn> {
  const eventName = NATIVE_EVENTS.WINDOW_VISIBILITY_CHANGED;
  assertCallback(callback, eventName);

  return subscribeWindowCustomEvent(eventName, (detail) => {
    if (!isWindowVisibilityChangedPayload(detail)) {
      return;
    }
    callback(detail.visible);
  });
}
