// WebView2 exposes chrome.webview before Python injects its API.
const REQUIRED_API_KEYS = ['get_workspace', 'assign_item', 'launch_item'] as const
const COLD_START_POLL_DELAYS_MS = [50, 100, 150, 200, 300, 500, 500, 500, 1000, 1000]

function hasCompletePyWebviewApi(host: EventTarget): boolean {
  const api = (host as { pywebview?: { api?: Record<string, unknown> } }).pywebview?.api
  return Boolean(api && REQUIRED_API_KEYS.every(key => typeof api[key] === 'function'))
}

export function connectHost(
  host: EventTarget & { location: { search: string } },
  mount: (demo: boolean) => void,
) {
  let disposed = false
  let mountedNative = false
  let pollTimer: ReturnType<typeof setTimeout> | undefined

  function clearPoll() {
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer)
      pollTimer = undefined
    }
  }

  function ready() {
    if (disposed || mountedNative) return
    mountedNative = true
    clearPoll()
    host.removeEventListener('pywebviewready', ready)
    mount(false)
  }

  host.addEventListener('pywebviewready', ready, { once: true })

  // A late-loaded bundle may have missed the one-shot event.
  if (hasCompletePyWebviewApi(host)) {
    ready()
    return () => {
      disposed = true
      clearPoll()
    }
  }

  const chrome = (host as { chrome?: { webview?: unknown } }).chrome
  const hasNativeRuntime = 'pywebview' in host || Boolean(chrome?.webview)
  const requested = new URLSearchParams(host.location.search).get('mock') === '1'
  if (requested && !hasNativeRuntime) {
    mount(true)
  } else if (hasNativeRuntime) {
    // Bounded backoff probe in case pywebviewready fired before bundle load while
    // window.pywebview.api finished attaching asynchronously, preventing manual F5 refresh.
    let step = 0
    const probe = () => {
      pollTimer = undefined
      if (disposed || mountedNative) return
      if (hasCompletePyWebviewApi(host)) {
        ready()
        return
      }
      if (step < COLD_START_POLL_DELAYS_MS.length) {
        const delay = COLD_START_POLL_DELAYS_MS[step++]
        pollTimer = setTimeout(probe, delay)
        ;(pollTimer as { unref?: () => void }).unref?.()
      }
    }
    pollTimer = setTimeout(probe, COLD_START_POLL_DELAYS_MS[step++])
    ;(pollTimer as { unref?: () => void }).unref?.()
  }

  return () => {
    disposed = true
    clearPoll()
    host.removeEventListener('pywebviewready', ready)
  }
}
