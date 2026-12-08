import {type Brief, type Tree, weatherForDate, weatherNotes} from './tree.ts'

export const Endpoint = {
  Preview: '/api/preview',
  Today: '/api/today',
  Result: '/api/result',
  Share: '/api/share',
  Join: '/api/join',
  Hint: '/api/hint',
  Next: '/api/next',
  OnMenuNewPost: '/internal/on/menu/new-post',
  OnAppInstall: '/internal/on/app/install',
  OnDailyTree: '/internal/scheduler/daily-tree',
} as const

export const DAY_MS = 86_400_000
export const utcDate = () => new Date().toISOString().slice(0, 10)
export const dayStart = (date: string) => Date.parse(`${date}T00:00:00.000Z`)

export type GrowthDiff = {tenders: number; removed: string[]; buds: string[]}
export type OvernightMove = {
  cut:
    | {fell: true; others: number}
    | {fell: false; percent: number; threshold: number}
  wire?: 'bent' | 'other-way' | 'unchanged' | 'fell'
}
export type GrowthHistory = GrowthDiff & {tree: Tree}
export type Overnight = GrowthHistory & {
  cutters: Record<string, string[]>
  mine?: OvernightMove
}
export type Community = GrowthDiff & {tomorrow: Tree; tomorrowDate: string}
export type Receipt = {score: number; streak: number}
export type Result = Receipt & {
  briefFit: number
  agreement: number | null
  echoed: number
  peers: string[]
  willRemove: boolean
  community: Community
  share: string
  shared: boolean
}

export type Preview = {
  date: string
  tree: Tree
  briefTitle: string
  tenders: number
  lastNight: GrowthHistory | null
  open: boolean
  signedIn: boolean
  played: boolean
  streak: number
}

export const hints = ['prune', 'confirm', 'wire'] as const
export type Hint = (typeof hints)[number]

export type Today = {
  date: string
  tree: Tree
  brief: Brief
  yesterday: Overnight | null
  closesAt: number
  open: boolean
  signedIn: boolean
  firstVisit: boolean
  seenHints: Hint[]
  tenders: number
  cutCounts: Record<string, number>
  streak: number
  result: Result | null
}

export type SubmitResponse = {result: Result; accepted: boolean}
export type ShareResponse = {status: 'posted' | 'copy'}
export type NextResponse = {url: string | null}
export type ErrorResponse = {error: string}

export function resultShareText(
  date: string,
  {score, streak}: Receipt,
): string {
  const weather = weatherForDate(date)
  const edition = weather ? `${date} · ${weatherNotes[weather].label}` : date
  return `One Tree · ${edition}\n${score}/100 · ${streak}-day streak`
}
