import {requestExpandedMode} from '@devvit/web/client'
import {dayStart} from '../shared/api.ts'
import {weatherForDate} from '../shared/tree.ts'
import {createPainter} from './art.ts'
import {getPreview} from './fetch.ts'
import {showWeather} from './weather.ts'

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing splash element ${id}`)
  return node as T
}

const button = element<HTMLButtonElement>('start-btn')
const label = element('start-label')
const date = element<HTMLTimeElement>('splash-date')
const brief = element('splash-brief')
const community = element('splash-community')
const note = element('splash-note')
const art = createPainter(element<HTMLCanvasElement>('splash-tree'), {
  miniature: true,
})
const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
let loaded = false
let refreshing = false

async function refresh() {
  if (refreshing) return
  refreshing = true
  try {
    const preview = await getPreview()
    loaded = true
    date.dateTime = preview.date
    date.textContent = `${dateFormat.format(dayStart(preview.date))} UTC`
    date.hidden = false
    brief.textContent = preview.briefTitle
    const weather = weatherForDate(preview.date)
    showWeather(element('splash-weather'), weather)
    const {tenders, lastNight} = preview
    community.textContent = preview.open
      ? `${tenders} ${tenders === 1 ? 'tender' : 'tenders'} today`
      : `${tenders} ${tenders === 1 ? 'tender' : 'tenders'} that day`
    community.hidden = false
    note.textContent = !preview.open
      ? 'Visit this day’s tree.'
      : tenders <= 2
        ? 'Be one of the first to tend it.'
        : lastNight?.tenders
          ? `${lastNight.tenders} shaped it last night.`
          : ''
    note.hidden = !note.textContent
    label.textContent = preview.played
      ? 'See your result'
      : preview.open && preview.signedIn
        ? 'Tend the tree'
        : 'Watch the tree'
    art.show({
      tree: preview.tree,
      weather,
      winter: preview.date.slice(5, 7) === '12',
      buds: lastNight ? new Set(lastNight.buds) : undefined,
    })
  } catch {
    if (!loaded) note.textContent = 'Live garden details are unavailable.'
  } finally {
    refreshing = false
    button.disabled = false
  }
}

button.addEventListener('click', event => {
  requestExpandedMode(event, 'game', {title: 'One Tree'})
})
window.addEventListener('focus', () => void refresh())
void refresh()
