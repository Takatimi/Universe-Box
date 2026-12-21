type Stop = () => void
type Events = {
  onDesktopChanged: (callback: () => void) => Promise<Stop>
  onWindowVisibilityChanged: (callback: (visible: boolean) => void) => Promise<Stop>
}

// Mutations and event-driven reads share one queue. Failed operations keep the last snapshot.
// Rapid desktop-changed bursts coalesce into a single queued read without dropping non-foreground updates.
export function createSession<T>(
  events: Events,
  read: () => Promise<T>,
  publish: (data: T) => void,
  visibility: (visible: boolean) => void,
  fail: (error: unknown) => void,
) {
  let pending = Promise.resolve()
  let generation = 0
  const stops = new Set<Stop>()
  let lastReportedVisible: boolean | undefined
  let readQueued = false

  function update(load: () => Promise<T>) {
    const token = generation
    pending = pending.then(async () => {
      if (token !== generation) return
      const data = await load()
      if (token === generation) publish(data)
    }).catch(reason => {
      if (token === generation) fail(reason)
    })
    return pending
  }

  function scheduleRead(token: number) {
    if (readQueued || token !== generation) return
    readQueued = true
    void update(async () => {
      readQueued = false
      return read()
    })
  }

  function stop() {
    generation++
    readQueued = false
    lastReportedVisible = undefined
    for (const off of stops) off()
    stops.clear()
  }

  function start() {
    stop()
    const token = generation
    const current = () => generation === token
    let ready = false
    async function subscribe(listener: Promise<Stop>) {
      const off = await listener
      if (current()) stops.add(off)
      else off()
    }
    return Promise.all([
      subscribe(events.onDesktopChanged(() => {
        if (!current() || !ready) return
        scheduleRead(token)
      })),
      subscribe(events.onWindowVisibilityChanged(value => {
        if (!current()) return
        if (lastReportedVisible !== value) {
          lastReportedVisible = value
          visibility(value)
        }
      })),
    ]).then(() => {
      if (!current()) return
      ready = true
      return update(read)
    }).catch(reason => {
      if (!current()) return
      stop()
      fail(reason)
    })
  }

  return { start, stop, update }
}
