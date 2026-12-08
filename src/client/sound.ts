const key = 'one-tree:muted'
let context: AudioContext | undefined
let muted = false

try {
  muted = localStorage.getItem(key) === '1'
} catch {
  // Sound still works when this frame cannot persist settings.
}

export function soundIsMuted() {
  return muted
}

export function toggleSound() {
  muted = !muted
  try {
    localStorage.setItem(key, muted ? '1' : '0')
  } catch {
    // Keep the setting for this session.
  }
}

export function unlockSound() {
  if (muted) return
  try {
    const Audio =
      window.AudioContext ||
      (window as Window & {webkitAudioContext?: typeof AudioContext})
        .webkitAudioContext
    if (!Audio) return
    context ??= new Audio()
    if (context.state === 'suspended') context.resume().catch(() => {})
  } catch {
    // Sound is optional when Web Audio is unavailable.
  }
}

export function playSound(kind: 'snip' | 'wire' | 'copy') {
  if (muted || context?.state !== 'running') return
  const start = context.currentTime
  const gain = context.createGain()
  gain.connect(context.destination)

  if (kind === 'snip') {
    const buffer = context.createBuffer(
      1,
      Math.ceil(context.sampleRate * 0.16),
      context.sampleRate,
    )
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const paper = context.createBufferSource()
    paper.buffer = buffer
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(2850, start)
    filter.frequency.exponentialRampToValueAtTime(1150, start + 0.13)
    paper.connect(filter).connect(gain)
    gain.gain.setValueAtTime(0.001, start)
    gain.gain.linearRampToValueAtTime(0.23, start + 0.009)
    gain.gain.exponentialRampToValueAtTime(0.006, start + 0.035)
    gain.gain.linearRampToValueAtTime(0.095, start + 0.051)
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.15)
    paper.start(start)
    paper.onended = () => gain.disconnect()
    return
  }

  const tone = context.createOscillator()
  tone.type = 'sine'
  tone.frequency.setValueAtTime(kind === 'wire' ? 620 : 392, start)
  tone.frequency.exponentialRampToValueAtTime(
    kind === 'wire' ? 435 : 587,
    start + 0.085,
  )
  tone.connect(gain)
  gain.gain.setValueAtTime(0.001, start)
  gain.gain.linearRampToValueAtTime(
    kind === 'wire' ? 0.042 : 0.028,
    start + 0.014,
  )
  gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18)
  tone.start(start)
  tone.stop(start + 0.19)
  tone.onended = () => gain.disconnect()
}
