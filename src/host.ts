// WebView2 exposes chrome.webview before Python injects its API.
export function connectHost(
  host: EventTarget & { location: { search: string } },
  mount: (demo: boolean) => void,
) {
  function ready() {
    mount(false)
  }
  host.addEventListener('pywebviewready', ready, { once: true })
  // A late-loaded bundle may have missed the one-shot event.
  const api = (host as { pywebview?: { api?: Record<string, unknown> } }).pywebview?.api
  if (api && ['get_workspace', 'assign_item', 'launch_item'].every(key => typeof api[key] === 'function')) {
    host.removeEventListener('pywebviewready', ready)
    ready()
    return () => {}
  }
  const chrome = (host as { chrome?: { webview?: unknown } }).chrome
  const requested = new URLSearchParams(host.location.search).get('mock') === '1'
  if (requested && !('pywebview' in host) && !chrome?.webview) mount(true)
  return () => host.removeEventListener('pywebviewready', ready)
}
