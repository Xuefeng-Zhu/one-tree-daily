import {cutPercent, type Weather, weatherNotes} from '../shared/tree.ts'

export function showWeather(chip: HTMLElement, weather: Weather | null) {
  chip.hidden = !weather
  if (!weather) return
  const {label, note} = weatherNotes[weather]
  chip.textContent =
    weather === 'frost' ? `${label} · ${cutPercent(weather)}% to fall` : label
  chip.title = note
}
