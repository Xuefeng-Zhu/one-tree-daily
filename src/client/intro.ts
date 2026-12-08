import type {Today} from '../shared/api.ts'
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

const introKey = 'one-tree:intro:v1'
const steps = [
  {
    title: 'Pick one branch to cut',
    text: 'Look for a cut that improves the brief. Tap a branch or use the arrow keys to preview it.',
  },
  {
    title: 'Wire one tip to bend it (optional)',
    text: 'Switch to Wire and drag a surviving tip. On a keyboard, pick a tip with the arrows and bend it with [ or ].',
  },
  {
    title: 'See what falls overnight',
    text: 'At midnight UTC, branches most tenders cut fall. Tomorrow you tend what’s left.',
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
  let afterClose: (() => void) | undefined
  let returnFocus: HTMLElement | undefined

  const showStep = () => {
    const current = steps[step]
    if (!current) return
    caption.textContent = `Step ${step + 1} of ${steps.length}`
    heading.textContent = current.title
    details.textContent = current.text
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

  const open = (focus: HTMLElement, onClose?: () => void) => {
    if (dialog.open) return
    beforeOpen()
    returnFocus = focus
    afterClose = onClose
    step = 0
    dialog.showModal()
    painter = createPainter(canvas, {animate: false})
    showStep()
  }

  launcher.disabled = false
  launcher.addEventListener('click', () => open(launcher))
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
    try {
      localStorage.setItem(introKey, 'seen')
    } catch {
      // The guide still works when browser storage is unavailable.
    }
    returnFocus?.focus({preventScroll: true})
    afterClose?.()
  })

  return function openOnFirstVisit(focus: HTMLElement, onClose: () => void) {
    let seen = false
    try {
      seen = localStorage.getItem(introKey) !== null
    } catch {
      // Treat unavailable storage as a new visit.
    }
    if (seen) return false
    open(focus, onClose)
    return true
  }
}
