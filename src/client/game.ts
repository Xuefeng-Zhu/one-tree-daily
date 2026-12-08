import {canRunAsUser, navigateTo} from '@devvit/web/client'
import type {GrowthDiff, OvernightMove, Result, Today} from '../shared/api.ts'
import {
  type Action,
  applyAction,
  branchPoint,
  clamp,
  fitness,
  geometry,
  MAX_BEND,
  type PlacedBranch,
  type Point,
  subtree,
  type Weather,
  type Wire,
  weatherForDate,
} from '../shared/tree.ts'
import {type CutMark, createPainter, REPLAY_MS, SNIP_MS} from './art.ts'
import {getNext, getToday, postResult, submitResult} from './fetch.ts'
import {setupIntro} from './intro.ts'
import {playSound, soundIsMuted, toggleSound, unlockSound} from './sound.ts'
import {showWeather} from './weather.ts'

type GardenElements = {
  action: HTMLButtonElement
  clear: HTMLButtonElement
  countdown: HTMLTimeElement
  date: HTMLTimeElement
  fitness: HTMLMeterElement
  'manual-share': HTMLDialogElement
  names: HTMLUListElement
  'next-date': HTMLAnchorElement
  prune: HTMLButtonElement
  replay: HTMLButtonElement
  'replay-again': HTMLButtonElement
  share: HTMLButtonElement
  'share-text': HTMLTextAreaElement
  sound: HTMLButtonElement
  'tomorrow-tree': HTMLCanvasElement
  tree: HTMLCanvasElement
  wire: HTMLButtonElement
}

function $<K extends keyof GardenElements>(id: K): GardenElements[K]
function $(id: string): HTMLElement
function $(id: string): HTMLElement {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing garden element ${id}`)
  return node
}

function buttonLabel(button: HTMLButtonElement, label: string) {
  if (button.firstChild) button.firstChild.textContent = `${label} `
}

const canvas = $('tree')
const painter = createPainter(canvas)
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const dateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

type PruneDrag = {id: number; point: Point; target?: CutMark; radius: number}
type WireDrag = {
  id: number
  tip: PlacedBranch
  angle: number
  start: Point
  previous: Wire | null
}

let daily: Today
let branches: PlacedBranch[] = []
let baseFit = 0
let cut: CutMark | null = null
let hover: CutMark | null | undefined = null
let wire: Wire | null = null
let mode: 'prune' | 'wire' = 'prune'
let result: Result | null = null
let activePointer: PruneDrag | WireDrag | null = null
let replayTimer: number | undefined
let replaying = false
let submitting = false
let sharing = false
let winter = false
let weather: Weather | null = null
let previewPainter: ReturnType<typeof createPainter> | undefined
let nextUrl: string | null = null
let nextCheck = 0
let refreshing = false

function canTend() {
  return daily?.signedIn && daily.open && Date.now() < daily.closesAt
}

function plural(count: number, singular: string, many = `${singular}s`) {
  return `${count} ${count === 1 ? singular : many}`
}

function growthDescription({removed, buds}: GrowthDiff) {
  const changes = []
  if (removed.length)
    changes.push(`${plural(removed.length, 'branch', 'branches')} shed`)
  if (buds.length) changes.push(plural(buds.length, 'new bud'))
  return changes.join(' · ') || 'No branches shed or new buds'
}

function showOvernightMove({cut, wire}: OvernightMove) {
  $('overnight-move').hidden = false
  $('overnight-cut').textContent = cut.fell
    ? cut.others
      ? `Your cut fell — you and ${plural(cut.others, 'other')} shaped this.`
      : 'Your cut fell — you shaped this on your own.'
    : `Your cut held — only ${cut.percent}% agreed (needs ${cut.threshold}%).`
  $('overnight-wire').hidden = !wire
  if (wire) {
    $('overnight-wire').textContent = {
      bent: 'Your wired tip took the bend.',
      'other-way': 'Your wired tip bent the other way.',
      unchanged: 'Your wired tip kept its shape.',
      fell: 'Your wired tip fell overnight.',
    }[wire]
  }
}

function updateSound() {
  const muted = soundIsMuted()
  $('sound').setAttribute('aria-pressed', String(muted))
  $('sound').title = muted ? 'Sound muted' : 'Sound on'
  $('sound').ariaLabel = muted ? 'Unmute sound' : 'Mute sound'
}

$('sound').addEventListener('click', () => {
  toggleSound()
  updateSound()
  unlockSound()
})
updateSound()

function setStreak(streak: number) {
  $('streak').textContent = !daily.signedIn
    ? 'Garden visitor'
    : streak
      ? `${streak}-day streak`
      : daily.firstVisit
        ? 'First visit'
        : 'Welcome back'
}

function updateFit(value: number) {
  const current = Math.round(value)
  const fit = $('fit')
  $('fitness').value = current
  $('fit-value').textContent = `${current}%`
  fit.style.setProperty('--fit', `${current}%`)
  fit.classList.toggle('is-lower', value < baseFit - 0.1)
}

function survivingTips() {
  const removed = subtree(daily.tree, cut?.id)
  return branches.filter(branch => branch.tip && !removed.has(branch.id))
}

function instruction(text: string) {
  if ($('instructions').textContent !== text)
    $('instructions').textContent = text
}

function updatePlay() {
  if (!canTend() || !branches.length) {
    $('tools').hidden = true
    $('fit').hidden = true
    canvas.tabIndex = -1
    canvas.setAttribute('role', 'img')
    canvas.ariaLabel = 'The community bonsai'
    canvas.classList.add('is-viewing')
    const open = daily.open && Date.now() < daily.closesAt
    const dormant = open && !branches.length
    $('action').disabled = dormant || (!open && !nextUrl)
    buttonLabel(
      $('action'),
      dormant
        ? 'Tree is dormant'
        : open
          ? 'Log in to play'
          : nextUrl
            ? 'Tend today’s tree'
            : 'Tending closed',
    )
    instruction(
      dormant
        ? 'New buds can grow after midnight UTC.'
        : open
          ? 'Everyone is welcome to watch the tree grow.'
          : 'This day’s tending has closed.',
    )
    if (!replaying)
      painter.show({tree: daily.tree, brief: daily.brief, winter, weather})
    return
  }
  const wiring = mode === 'wire'
  const candidate = wiring ? cut : (hover ?? cut)
  const removed = subtree(daily.tree, candidate?.id)
  const previewWire = wire && !removed.has(wire.branchId) ? wire : null
  const availableTips = cut ? survivingTips() : []
  const tips = wiring ? new Set(availableTips.map(branch => branch.id)) : null
  $('garden').classList.toggle('is-wiring', wiring)
  $('prune').setAttribute('aria-pressed', String(!wiring))
  $('wire').setAttribute('aria-pressed', String(wiring))
  $('wire').disabled = !availableTips.length
  $('clear').hidden = wiring ? !wire : !cut
  $('clear').setAttribute('aria-label', wiring ? 'Clear wire' : 'Clear cut')

  if (wiring) {
    instruction(
      wire?.angle
        ? 'Drag again to adjust the copper wire.'
        : 'Drag a marked tip to bend it.',
    )
  } else if (hover && activePointer) {
    instruction('Release to select this cut.')
  } else if (hover && cut && hover.id !== cut.id) {
    instruction('Click a branch to switch cuts.')
  } else if (cut) {
    const cutBranches = subtree(daily.tree, cut.id)
    const leaves = branches.filter(
      branch => branch.tip && cutBranches.has(branch.id),
    ).length
    const next = availableTips.length
      ? 'Wire a tip or confirm.'
      : 'Confirm to save your cut.'
    instruction(`${plural(leaves, 'tip')} in your cut. ${next}`)
  } else {
    instruction('Tap a branch to preview your cut.')
  }

  $('action').disabled = !cut || submitting
  buttonLabel($('action'), wire?.angle ? 'Confirm tending' : 'Confirm cut')
  updateFit(
    fitness(applyAction(daily.tree, candidate?.id, previewWire), daily.brief),
  )

  if (!replaying) {
    painter.show({
      tree: previewWire
        ? applyAction(daily.tree, undefined, previewWire)
        : daily.tree,
      brief: daily.brief,
      ghost: removed,
      mark: wiring ? null : candidate,
      wireId: previewWire?.branchId,
      tips,
      winter,
      weather,
    })
  }
}

function finishReplay(focusCanvas = false) {
  if (!replaying) return
  clearTimeout(replayTimer)
  replaying = false
  const hadFocus = document.activeElement === $('replay')
  $('scene-label').hidden = true
  $('replay').hidden = true
  $('replay-again').hidden = motion.matches
  updatePlay()
  if (focusCanvas || hadFocus) canvas.focus({preventScroll: true})
}

function replayOvernight() {
  if (submitting || motion.matches || !daily.yesterday) return
  finishReplay()
  replaying = true
  hover = null
  $('scene-label').hidden = false
  $('replay').hidden = false
  $('replay-again').hidden = true
  painter.show({tree: daily.tree, yesterday: daily.yesterday, winter, weather})
  replayTimer = window.setTimeout(finishReplay, REPLAY_MS)
}

$('replay').addEventListener('click', () => finishReplay(true))
$('replay-again').addEventListener('click', () => {
  replayOvernight()
  $('replay').focus({preventScroll: true})
})
motion.addEventListener('change', () => {
  if (!daily || result) return
  if (motion.matches) finishReplay()
  $('replay-again').hidden = !daily.yesterday || motion.matches || replaying
})

function distanceToSegment(point: Point, start: Point, end: Point) {
  const vx = end[0] - start[0]
  const vy = end[1] - start[1]
  const t = clamp(
    ((point[0] - start[0]) * vx + (point[1] - start[1]) * vy) /
      (vx * vx + vy * vy),
    0,
    1,
  )
  return {
    distance: Math.hypot(
      point[0] - start[0] - vx * t,
      point[1] - start[1] - vy * t,
    ),
    t,
  }
}

function nearestBranch(point: Point, radius: number) {
  let best: CutMark | undefined
  let minimum = radius
  for (const branch of branches) {
    let start = branchPoint(branch, 0.13)
    for (let step = 1; step <= 8; step++) {
      const t = 0.13 + step * 0.106
      const end = branchPoint(branch, t)
      const hit = distanceToSegment(point, start, end)
      if (hit.distance < minimum) {
        minimum = hit.distance
        best = {id: branch.id, t: t - (1 - hit.t) * 0.106}
      }
      start = end
    }
  }
  return best
}

function nearestTip(point: Point) {
  const shown = wire
    ? geometry(applyAction(daily.tree, undefined, wire))
    : branches
  const candidates = new Set(survivingTips().map(branch => branch.id))
  let best: PlacedBranch | undefined
  let minimum = painter.hitRadius(22)
  for (const branch of shown) {
    if (!candidates.has(branch.id)) continue
    const distance = Math.hypot(point[0] - branch.x, point[1] - branch.y)
    if (distance < minimum) {
      minimum = distance
      best = branch
    }
  }
  return best
}

function nearestAlong(start: Point, end: Point, radius: number) {
  const steps = Math.ceil(Math.hypot(end[0] - start[0], end[1] - start[1]) / 7)
  for (let i = steps - 1; i > 0; i--) {
    const hit = nearestBranch(
      [
        start[0] + ((end[0] - start[0]) * i) / steps,
        start[1] + ((end[1] - start[1]) * i) / steps,
      ],
      radius,
    )
    if (hit) return hit
  }
}

function selectCut(target: CutMark) {
  cut = target
  hover = null
  if (wire && subtree(daily.tree, cut.id).has(wire.branchId)) wire = null
  updatePlay()
}

function previewCut(target: CutMark | null | undefined) {
  if (
    target?.id === hover?.id &&
    Math.abs((target?.t ?? 0) - (hover?.t ?? 0)) < 0.07
  )
    return
  hover = target
  updatePlay()
}

canvas.addEventListener('pointerdown', event => {
  if (!canTend() || result || event.button !== 0 || activePointer || submitting)
    return
  unlockSound()
  finishReplay()
  const point = painter.point(event)
  if (mode === 'wire') {
    const tip = nearestTip(point)
    if (!tip) return
    const previous = wire
    const angle = wire?.branchId === tip.id ? wire.angle : 0
    wire = {branchId: tip.id, angle}
    activePointer = {id: event.pointerId, tip, angle, start: point, previous}
    updatePlay()
  } else {
    const radius = painter.hitRadius(event.pointerType === 'mouse' ? 10 : 16)
    const target = nearestBranch(point, radius)
    activePointer = {id: event.pointerId, point, target, radius}
    previewCut(target)
  }
  canvas.setPointerCapture(event.pointerId)
})

canvas.addEventListener('pointermove', event => {
  if (!canTend() || result || submitting) return
  const drag = activePointer
  const point = painter.point(event)
  if (!drag) {
    if (!replaying && mode === 'prune' && event.pointerType === 'mouse') {
      previewCut(nearestBranch(point, painter.hitRadius(10)))
    }
    return
  }
  if (drag.id !== event.pointerId) return
  if ('tip' in drag) {
    const {x0, y0} = drag.tip
    const startAngle = Math.atan2(drag.start[1] - y0, drag.start[0] - x0)
    const endAngle = Math.atan2(point[1] - y0, point[0] - x0)
    const turn = Math.atan2(
      Math.sin(endAngle - startAngle),
      Math.cos(endAngle - startAngle),
    )
    wire = {
      branchId: drag.tip.id,
      angle: clamp(drag.angle + turn, -MAX_BEND, MAX_BEND),
    }
    updatePlay()
  } else {
    const target =
      nearestBranch(point, drag.radius) ??
      nearestAlong(drag.point, point, drag.radius)
    drag.target = target ?? drag.target
    drag.point = point
    previewCut(drag.target)
  }
})

canvas.addEventListener('pointerleave', () => {
  if (!activePointer && !submitting && hover) previewCut(null)
})

canvas.addEventListener('pointerup', event => {
  const drag = activePointer
  if (drag?.id !== event.pointerId) return
  activePointer = null
  unlockSound()
  if ('tip' in drag) {
    if (wire && Math.abs(wire.angle - drag.angle) > 0.04) {
      navigator.vibrate?.(9)
      playSound('wire')
    }
  } else if (drag.target) {
    selectCut(drag.target)
  }
})

function cancelDrag() {
  if (!activePointer) return
  const drag = activePointer
  const {id} = drag
  activePointer = null
  if ('tip' in drag) wire = drag.previous
  hover = null
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
  updatePlay()
}

for (const type of ['pointercancel', 'lostpointercapture'] as const) {
  canvas.addEventListener(type, event => {
    if (activePointer?.id === event.pointerId) cancelDrag()
  })
}
window.addEventListener('resize', cancelDrag)

canvas.addEventListener('keydown', event => {
  if (!canTend() || result || submitting) return
  if (mode === 'wire' && ['[', ']'].includes(event.key)) {
    event.preventDefault()
    finishReplay()
    unlockSound()
    const tip = wire?.branchId ?? survivingTips()[0]?.id
    if (!tip) return
    const angle = clamp(
      (wire?.angle ?? 0) + (event.key === '[' ? -0.12 : 0.12),
      -MAX_BEND,
      MAX_BEND,
    )
    wire = {branchId: tip, angle}
    playSound('wire')
    updatePlay()
  } else if (
    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
  ) {
    event.preventDefault()
    finishReplay()
    const direction = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1
    const choices = (mode === 'wire' ? survivingTips() : branches.slice()).sort(
      (a, b) => a.x - b.x || a.y - b.y,
    )
    const current = choices.findIndex(
      branch => branch.id === (mode === 'wire' ? wire?.branchId : cut?.id),
    )
    const start = current < 0 ? (direction === 1 ? -1 : 0) : current
    const next = choices[(start + direction + choices.length) % choices.length]
    if (!next) return
    if (mode === 'wire') {
      if (next.id !== wire?.branchId) wire = {branchId: next.id, angle: 0}
      updatePlay()
    } else {
      selectCut({id: next.id, t: 0.54})
    }
  } else if (event.key === 'Escape') {
    finishReplay()
    hover = null
    updatePlay()
  }
})

$('prune').addEventListener('click', () => {
  if (!canTend() || submitting) return
  cancelDrag()
  finishReplay()
  mode = 'prune'
  hover = null
  updatePlay()
})
$('wire').addEventListener('click', () => {
  if (!canTend() || !cut || submitting) return
  cancelDrag()
  finishReplay()
  mode = 'wire'
  hover = null
  updatePlay()
  canvas.focus({preventScroll: true})
})
$('clear').addEventListener('click', () => {
  if (!canTend() || submitting) return
  cancelDrag()
  finishReplay()
  wire = null
  hover = null
  if (mode === 'prune') cut = null
  updatePlay()
  canvas.focus({preventScroll: true})
})

async function refreshNextPost() {
  try {
    const {url} = await getNext()
    if (!url) return
    nextUrl = url
    const link = $('next-date')
    link.href = url
    link.textContent = 'Tend today’s tree →'
    link.hidden = false
    if (!result && !replaying) updatePlay()
  } catch {
    // The next edition may still be opening.
  }
}

function tick() {
  if (!daily || document.hidden) return
  const now = Date.now()
  const seconds = Math.max(0, Math.ceil((daily.closesAt - now) / 1000))
  if (result) {
    const parts = [
      Math.floor(seconds / 3600),
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ]
    const timer = $('countdown')
    timer.hidden = !seconds
    timer.textContent = parts
      .map(value => String(value).padStart(2, '0'))
      .join(':')
    timer.dateTime = `PT${parts[0]}H${parts[1]}M${parts[2]}S`
    $('countdown-label').textContent = seconds
      ? 'Next UTC day in'
      : 'This tending day has ended.'
  }
  if (!seconds && daily.open) {
    daily.open = false
    if (result) void refreshResult()
    else if (!submitting) {
      cancelDrag()
      updatePlay()
    }
  }
  if (!seconds && !nextUrl && now >= nextCheck) {
    nextCheck = now + 15_000
    void refreshNextPost()
  }
}

$('next-date').addEventListener('click', event => {
  event.preventDefault()
  if (nextUrl) navigateTo(nextUrl)
})

function updateResult(data: Result) {
  result = data
  $('agreement').textContent =
    data.agreement === null ? '—' : String(data.agreement)
  $('agreement-unit').hidden = data.agreement === null

  const open = Date.now() < daily.closesAt
  const otherTenders = data.community.tenders - 1
  $('echo').textContent =
    otherTenders <= 0
      ? open
        ? 'You’re the first tender today.'
        : 'You tended the tree on your own that day.'
      : data.echoed
        ? `${data.echoed} of ${plural(otherTenders, 'other tender')} made a similar cut.`
        : `Your cut stood alone among ${plural(otherTenders, 'other tender')}.`
  $('avatars').replaceChildren()
  $('names').replaceChildren()
  for (const name of data.peers) {
    const handle = document.createElement('li')
    handle.textContent = `u/${name}`
    $('names').append(handle)
    const avatar = document.createElement('span')
    avatar.className = 'avatar'
    avatar.textContent = name.charAt(0).toUpperCase()
    $('avatars').append(avatar)
  }

  $('forecast-label').textContent = open
    ? 'Tomorrow’s tree'
    : 'After overnight growth'
  $('prediction').textContent = open
    ? data.willRemove
      ? 'Your branch is likely to fall'
      : 'Your branch is likely to stay'
    : data.willRemove
      ? 'Your branch fell overnight'
      : 'Your branch stayed'
  $('forecast-detail').textContent = growthDescription(data.community)
  previewPainter ??= createPainter($('tomorrow-tree'), {miniature: true})
  previewPainter.show({
    tree: data.community.tomorrow,
    buds: new Set(data.community.buds),
    winter: data.community.tomorrowDate.slice(5, 7) === '12',
    weather: weatherForDate(data.community.tomorrowDate),
  })
  if (data.shared) markShared()
}

function showResult(data: Result, focus = false) {
  const moveFocus = focus || $('garden').contains(document.activeElement)
  clearTimeout(replayTimer)
  painter.dispose()
  setStreak(data.streak)
  $('garden').hidden = true
  $('finished').hidden = false
  $('result-brief').textContent = daily.brief.title
  $('score').textContent = String(data.score)
  $('result-streak').textContent = String(data.streak)
  updateResult(data)
  tick()
  if (moveFocus) $('result-title').focus({preventScroll: true})
}

async function refreshResult() {
  if (!result || refreshing || document.hidden) return
  refreshing = true
  try {
    const {result: updated} = await getToday()
    if (updated) updateResult(updated)
  } catch {
    // Keep the last community forecast visible during a network interruption.
  } finally {
    refreshing = false
  }
}

async function confirmCut() {
  if (!daily || submitting || activePointer || (daily.open && !branches.length))
    return
  if (!canTend()) {
    if (nextUrl) navigateTo(nextUrl)
    else if (!daily.signedIn && daily.open && Date.now() < daily.closesAt) {
      navigateTo('https://www.reddit.com/login/')
    }
    return
  }
  if (!cut) return
  unlockSound()
  finishReplay()
  submitting = true
  $('action').disabled = true
  buttonLabel($('action'), 'Saving cut…')
  const selected: Action = {cutId: cut.id}
  if (wire && Math.abs(wire.angle) > 0.005) selected.wire = wire
  try {
    const {result: data, accepted} = await submitResult(selected)
    if (accepted) {
      navigator.vibrate?.(18)
      playSound('snip')
    }
    if (motion.matches || !accepted) {
      showResult(data, true)
    } else {
      instruction('Cut saved.')
      buttonLabel($('action'), 'Preparing result…')
      painter.snip(subtree(daily.tree, selected.cutId))
      window.setTimeout(() => showResult(data, true), SNIP_MS)
    }
  } catch (error) {
    submitting = false
    updatePlay()
    instruction(
      error instanceof Error
        ? error.message
        : 'Could not save your cut. Try again.',
    )
  }
}

function markShared() {
  const button = $('share')
  buttonLabel(button, 'Posted to comments')
  $('share-icon').textContent = '✓'
  button.disabled = true
  $('share-status').textContent = 'Your score is in the pinned comment thread.'
}

async function copyResult(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    buttonLabel($('share'), 'Copied for Reddit comments')
    $('share-icon').textContent = '✓'
    $('share-status').textContent =
      'Result copied. Paste it into the pinned score thread.'
    playSound('copy')
  } catch {
    const target = $('share-text')
    target.value = text
    if (!$('manual-share').open) $('manual-share').showModal()
    target.focus()
    target.select()
    $('share-status').textContent =
      'Copy your score into the pinned comment thread.'
  }
}

async function shareResult(event: MouseEvent) {
  if (!result || sharing || result.shared) return
  unlockSound()
  sharing = true
  $('share').disabled = true
  buttonLabel($('share'), 'Posting…')
  try {
    const allowed = await canRunAsUser(event).catch(() => false)
    const response = allowed ? await postResult().catch(() => null) : null
    if (response?.status === 'posted') {
      result.shared = true
      markShared()
      playSound('copy')
    } else {
      buttonLabel($('share'), 'Post to comments')
      await copyResult(result.share)
    }
  } finally {
    sharing = false
    $('share').disabled = result.shared
  }
}

$('action').addEventListener('click', () => void confirmCut())
$('share').addEventListener('click', event => void shareResult(event))

async function openGarden() {
  daily = await getToday()
  weather = weatherForDate(daily.date)
  showWeather($('weather'), weather)
  showWeather($('result-weather'), weather)
  const openIntro = setupIntro(daily, () => {
    cancelDrag()
    finishReplay()
  })
  $('date').dateTime = daily.date
  $('date').textContent = dateFormat.format(new Date(`${daily.date}T00:00:00Z`))
  setStreak(daily.streak)
  if (daily.yesterday?.mine) showOvernightMove(daily.yesterday.mine)
  if (daily.result) {
    showResult(daily.result)
  } else {
    winter = daily.date.slice(5, 7) === '12'
    branches = geometry(daily.tree)
    baseFit = fitness(daily.tree, daily.brief)
    $('brief-title').textContent = daily.brief.title
    $('brief-description').textContent = daily.brief.description
    $('fit').style.setProperty('--base', `${Math.round(baseFit)}%`)
    $('fit').hidden = !canTend() || !branches.length
    $('tenders').textContent = daily.yesterday
      ? daily.yesterday.tenders === 0
        ? 'The tree grew quietly overnight.'
        : `${plural(daily.yesterday.tenders, 'tender')} shaped this tree last night.`
      : 'This tree was planted today.'
    $('overnight').textContent = daily.yesterday
      ? growthDescription(daily.yesterday)
      : daily.tenders <= 2
        ? 'Be one of the first to tend it.'
        : `${plural(daily.tenders, 'tender')} today`
    updatePlay()
    if (
      !daily.firstVisit ||
      !openIntro(
        canTend() && branches.length ? canvas : $('how-to'),
        replayOvernight,
      )
    ) {
      replayOvernight()
    }
    tick()
  }
  window.setInterval(tick, 1000)
  window.setInterval(() => {
    if (daily.open) void refreshResult()
  }, 30_000)
  document.addEventListener('visibilitychange', () => {
    tick()
    void refreshResult()
  })
}

void openGarden().catch(() => {
  $('brief-title').textContent = 'The garden is unavailable'
  instruction('Reload to try again.')
})
