// Browsers slow down the timers of a hidden tab, first to once a second and
// then to once a minute. The race of all guests runs in the host's tab, so
// keep time in a worker, which is not affected.
//
// The page confirms every tick. After a long pause there is one waiting,
// not a thousand.
const SOURCE = `let waiting = false
onmessage = e => {
  if (!e.data) { waiting = false; return }
  setInterval(() => {
    if (waiting) return
    waiting = true
    postMessage(0)
  }, e.data)
}`

// Call fn every ms milliseconds. Returns a function that stops it.
export function every(ms, fn) {
  let worker, timer, url, stopped = false
  function release() {
    if (url) URL.revokeObjectURL(url)
    worker?.terminate()
    worker = url = undefined
  }
  function plain() {
    release()
    if (!stopped && !timer) timer = setInterval(fn, ms)
  }
  try {
    url = URL.createObjectURL(new Blob([SOURCE], {type: 'text/javascript'}))
    worker = new Worker(url)
    worker.onmessage = () => {
      if (stopped) return
      worker.postMessage(0)
      fn()
    }
    // A page policy may forbid workers. Their error arrives later.
    worker.onerror = plain
    worker.postMessage(ms)
  } catch { plain() }
  return () => {
    stopped = true
    clearInterval(timer)
    release()
  }
}

// The same for a single call.
export function after(ms, fn) {
  const stop = every(ms, () => { stop(); fn() })
  return stop
}
