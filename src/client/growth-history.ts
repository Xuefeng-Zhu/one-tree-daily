import type {GrowthHistory} from '../shared/api.ts'
import {shiftDate, type Tree, weatherForDate} from '../shared/tree.ts'
import {createPainter} from './art.ts'

export function setupGrowthHistory() {
  const history = document.getElementById('growth-history')
  const before = document.getElementById('history-before')
  const arrow = document.getElementById('history-arrow')
  const yesterdayCanvas =
    document.querySelector<HTMLCanvasElement>('#yesterday-tree')
  const todayCanvas = document.querySelector<HTMLCanvasElement>('#today-tree')
  if (!history || !before || !arrow || !yesterdayCanvas || !todayCanvas)
    throw new Error('Missing growth history')

  const options = {miniature: true, animate: false}
  const yesterday = createPainter(yesterdayCanvas, options)
  const today = createPainter(todayCanvas, options)

  return (date: string, tree: Tree, previous: GrowthHistory | null) => {
    history.hidden = false
    before.hidden = arrow.hidden = !previous
    todayCanvas.ariaLabel = previous
      ? "Today's tree after overnight growth"
      : 'The first day’s tree'
    today.show({
      tree,
      weather: weatherForDate(date),
      winter: date.slice(5, 7) === '12',
      buds: previous ? new Set(previous.buds) : undefined,
    })
    if (!previous) return
    const priorDate = shiftDate(date, -1)
    yesterdayCanvas.ariaLabel = previous.removed.length
      ? "Yesterday's tree, with fallen branches faded"
      : "Yesterday's tree. No branches fell."
    yesterday.show({
      tree: previous.tree,
      weather: weatherForDate(priorDate),
      winter: priorDate.slice(5, 7) === '12',
      ghost: new Set(previous.removed),
    })
  }
}
