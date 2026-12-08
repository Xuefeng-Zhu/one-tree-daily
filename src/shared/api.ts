import type {Brief, Tree} from './tree.ts'

export const Endpoint = {
  Preview: '/api/preview',
  Today: '/api/today',
  Result: '/api/result',
  Share: '/api/share',
  Next: '/api/next',
  OnMenuNewPost: '/internal/on/menu/new-post',
  OnAppInstall: '/internal/on/app/install',
  OnDailyTree: '/internal/scheduler/daily-tree',
} as const

export const DAY_MS = 86_400_000
export const utcDate = () => new Date().toISOString().slice(0, 10)
export const dayStart = (date: string) => Date.parse(`${date}T00:00:00.000Z`)

export type GrowthDiff = {tenders: number; removed: string[]; buds: string[]}
export type Overnight = GrowthDiff & {tree: Tree}
export type Community = GrowthDiff & {tomorrow: Tree; tomorrowDate: string}
export type Receipt = {score: number; streak: number}
export type Result = Receipt & {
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
  lastNight: GrowthDiff | null
  open: boolean
  signedIn: boolean
  played: boolean
}

export type Today = {
  date: string
  tree: Tree
  brief: Brief
  yesterday: Overnight | null
  closesAt: number
  open: boolean
  signedIn: boolean
  firstVisit: boolean
  tenders: number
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
  return `One Tree · ${date}\n${score}/100 · ${streak}-day streak`
}
