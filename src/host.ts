// WebView2 exposes chrome.webview before Python injects its API.
export function connectHost(
  host: EventTarget & { location: { search: string } },
  mount: (demo: boolean) => void,
) {
  function ready() {
    mount(false)
  }
  host.addEventListener('pywebviewready', ready, { once: true })
  const chrome = (host as { chrome?: { webview?: unknown } }).chrome
  const requested = new URLSearchParams(host.location.search).get('mock') === '1'
  if (requested && !('pywebview' in host) && !chrome?.webview) mount(true)
  return () => host.removeEventListener('pywebviewready', ready)
}
