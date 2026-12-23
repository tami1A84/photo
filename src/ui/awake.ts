// 画面が消えないようにする（Screen Wake Lock）。返る関数で戻す。使えない環境では何もしない。

type Lock = { release: () => Promise<void> }

export function keepAwake(): () => void {
  let lock: Lock | null = null
  let done = false
  const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }
  void nav.wakeLock?.request('screen').then(
    (l) => {
      if (done) return void l.release().catch(() => {})
      lock = l
    },
    () => {},
  )
  return () => {
    done = true
    void lock?.release().catch(() => {})
    lock = null
  }
}
