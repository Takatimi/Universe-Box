import { listen, type Event } from '@tauri-apps/api/event';
import { NativeAdapterError, normalizeNativeError } from './errors';
import {
  TAURI_EVENTS,
  type DesktopChanged,
  type UnlistenFn,
  type WindowVisibilityChanged,
} from './types';
import { assertCallback, isWindowVisibilityChangedPayload } from './validators';

function createSafeUnlisten(
  rawUnlisten: UnlistenFn,
  onDispose: () => void,
): UnlistenFn {
  let disposed = false;

  return () => {
    if (disposed) {
      return;
    }

    disposed = true;
    onDispose();

    try {
      rawUnlisten();
    } catch {
      // Suppress teardown errors so unmount cleanup remains safe and idempotent.
    }
  };
}

async function subscribeEvent<TPayload>(
  eventName: string,
  handler: (event: Event<TPayload>) => void,
): Promise<UnlistenFn> {
  let active = true;

  try {
    const rawUnlisten = await listen<TPayload>(eventName, (event) => {
      if (!active) {
        return;
      }
      handler(event);
    });

    if (typeof rawUnlisten !== 'function') {
      throw new NativeAdapterError({
        code: 'INVALID_RESPONSE',
        message: `listen("${eventName}") did not return an unlisten function`,
        source: 'adapter',
        operation: eventName,
      });
    }

    return createSafeUnlisten(rawUnlisten, () => {
      active = false;
    });
  } catch (error) {
    active = false;
    throw normalizeNativeError(error, eventName);
  }
}

export async function onDesktopChanged(callback: () => void): Promise<UnlistenFn> {
  const eventName = TAURI_EVENTS.DESKTOP_CHANGED;
  assertCallback(callback, eventName);

  return subscribeEvent<DesktopChanged>(eventName, (event) => {
    if (event.payload !== null && event.payload !== undefined) {
      return;
    }
    callback();
  });
}

export async function onWindowVisibilityChanged(
  callback: (visible: boolean) => void,
): Promise<UnlistenFn> {
  const eventName = TAURI_EVENTS.WINDOW_VISIBILITY_CHANGED;
  assertCallback(callback, eventName);

  return subscribeEvent<WindowVisibilityChanged>(eventName, (event) => {
    if (!isWindowVisibilityChangedPayload(event.payload)) {
      return;
    }
    callback(event.payload.visible);
  });
}
