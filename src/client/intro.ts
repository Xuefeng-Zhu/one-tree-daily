import {type Hint, hints, type Today} from '../shared/api.ts'
import {
  applyAction,
  cutPercent,
  geometry,
  rankedCuts,
  subtree,
  weatherForDate,
  weatherNotes,
} from '../shared/tree.ts'
import {createPainter} from './art.ts'

export const keyboardHints = matchMedia('(hover: hover) and (pointer: fine)')

const steps = [
  {
    title: 'Pick one branch to cut',
    text: 'Preview a cut that fits today’s brief and helps shape tomorrow’s tree.',
  },
  {
    title: 'Wire one tip to bend it (optional)',
    text: 'Drag a surviving tip to guide where it grows tomorrow.',
    keyboard: 'Or pick a tip with the arrow keys and bend it with [ or ].',
  },
  {
    title: 'See what falls overnight',
    text: 'At midnight UTC, branches with enough support fall.',
  },
]

export function setupIntro({tree, brief, date}: Today, beforeOpen: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#intro')
  const canvas = document.querySelector<HTMLCanvasElement>('#intro-tree')
  const launcher = document.querySelector<HTMLButtonElement>('#how-to')
  const skip = document.querySelector<HTMLButtonElement>('#intro-skip')
  const next = document.querySelector<HTMLButtonElement>('#intro-next')
  const heading = document.getElementById('intro-title')
  const caption = document.getElementById('intro-step')
  const details = document.getElementById('intro-text')
  const weatherTip = document.getElementById('intro-weather')
  if (
    !dialog ||
    !canvas ||
    !launcher ||
    !skip ||
    !next ||
    !heading ||
    !caption ||
    !details ||
    !weatherTip
  ) {
    throw new Error('Missing How to play controls')
  }

  const weather = weatherForDate(date)
  const winter = date.slice(5, 7) === '12'
  let painter: ReturnType<typeof createPainter> | undefined
  let step = 0

  const updateDetails = (current: (typeof steps)[number]) => {
    details.textContent =
      keyboardHints.matches && current.keyboard
        ? `${current.text} ${current.keyboard}`
        : current.text
  }

  const showStep = () => {
    const current = steps[step]
    if (!current) return
    caption.textContent = `Step ${step + 1} of ${steps.length}`
    heading.textContent = current.title
    updateDetails(current)
    const last = step === steps.length - 1
    const threshold = `A branch falls with ${cutPercent(weather)}% support.`
    const note = weather ? weatherNotes[weather].note : ''
    weatherTip.textContent = last
      ? weather === 'frost'
        ? note
        : `${threshold} ${note}`.trimEnd()
      : ''
    weatherTip.hidden = !weatherTip.textContent
    next.textContent = last ? 'Done' : 'Next'
    skip.hidden = last
    const scene = {tree, brief, weather, winter}
    const suggestion = last
      ? undefined
      : rankedCuts(tree, brief).find(cut => cut.gain > 0)
    if (last || (step === 0 && !suggestion)) {
      canvas.ariaLabel = 'Today’s bonsai'
      painter?.show(scene)
    } else if (step === 0 && suggestion) {
      canvas.ariaLabel = 'Scissors point to a cut that improves today’s brief.'
      painter?.show({
        ...scene,
        spotlight: {mark: {id: suggestion.id, t: 0.48}, tool: 'prune'},
      })
    } else {
      const ghost = subtree(tree, suggestion?.id)
      const tip = geometry(tree).find(
        branch => branch.tip && !ghost.has(branch.id),
      )
      canvas.ariaLabel = tip
        ? 'An arrow points to the copper wire on a surviving tip.'
        : 'Today’s bonsai'
      painter?.show(
        tip
          ? {
              ...scene,
              tree: applyAction(tree, undefined, {
                branchId: tip.id,
                angle: 0.27,
              }),
              ghost,
              wireId: tip.id,
              tips: new Set([tip.id]),
              spotlight: {mark: {id: tip.id, t: 1}, tool: 'wire'},
            }
          : scene,
      )
    }
    heading.focus({preventScroll: true})
  }

  const open = () => {
    if (dialog.open) return
    beforeOpen()
    step = 0
    dialog.showModal()
    painter = createPainter(canvas, {animate: false})
    showStep()
  }

  launcher.disabled = false
  launcher.addEventListener('click', open)
  keyboardHints.addEventListener('change', () => {
    const current = steps[step]
    if (dialog.open && current) updateDetails(current)
  })
  skip.addEventListener('click', () => dialog.close())
  next.addEventListener('click', () => {
    if (step === steps.length - 1) dialog.close()
    else {
      step++
      showStep()
    }
  })
  dialog.addEventListener('close', () => {
    painter?.dispose()
    painter = undefined
    launcher.focus({preventScroll: true})
  })
}

export function setupHints(
  daily: Today,
  storageKey: string,
  persist: (hint: Hint) => Promise<unknown>,
  onDismiss: () => void,
) {
  const seen = new Set(daily.seenHints)
  const pending = new Set<Hint>()
  const status = document.getElementById('hint-status')
  const entries = {
    prune: document.getElementById('tree'),
    confirm: document.getElementById('action'),
    wire: document.getElementById('wire'),
  }
  const key = (hint: Hint) => `${storageKey}:${hint}`
  let visible: Hint | undefined

  function sync() {
    for (const hint of pending) {
      pending.delete(hint)
      void persist(hint).catch(() => pending.add(hint))
    }
  }

  function available(hint: Hint) {
    return daily.firstVisit && !seen.has(hint)
  }

  function complete(hint: Hint) {
    if (!available(hint)) return
    seen.add(hint)
    try {
      localStorage.setItem(key(hint), '1')
    } catch {
      // The server can remember the hint when browser storage is unavailable.
    }
    pending.add(hint)
    sync()
  }

  function show(hint?: Hint) {
    const next = hint && available(hint) ? hint : undefined
    if (visible === next) return
    for (const name of hints) {
      const mark = document.getElementById(`hint-${name}`)
      if (mark) mark.hidden = name !== next
      if (name === next)
        entries[name]?.setAttribute('aria-describedby', `hint-${name}-text`)
      else entries[name]?.removeAttribute('aria-describedby')
    }
    if (status) {
      status.textContent = next
        ? (document.getElementById(`hint-${next}-text`)?.textContent ?? '')
        : ''
    }
    visible = next
  }

  if (daily.firstVisit) {
    for (const hint of hints) {
      const mark = document.getElementById(`hint-${hint}`)
      mark?.querySelector('button')?.addEventListener('click', () => {
        complete(hint)
        onDismiss()
        entries[hint]?.focus({preventScroll: true})
      })
      try {
        if (!seen.has(hint) && localStorage.getItem(key(hint)) === '1') {
          seen.add(hint)
          pending.add(hint)
        }
      } catch {
        // Seen hints are also loaded with the signed-in player's edition.
      }
    }
    sync()
  }

  return {available, complete, show, sync}
}
