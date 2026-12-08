import {setTimeout as delay} from 'node:timers/promises'
import {redis} from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {
  DAY_MS,
  dayStart,
  type GrowthDiff,
  type GrowthHistory,
  type Hint,
  hints,
  type Overnight,
  type OvernightMove,
  type Preview,
  type Receipt,
  type Result,
  resultShareText,
  type SubmitResponse,
  type Today,
} from '../shared/api.ts'
import {
  type Action,
  applyAction,
  type Brief,
  CUT_PERCENT,
  countCuts,
  createTree,
  cutPercent,
  cutSupport,
  dailyBrief,
  fitness,
  geometry,
  growOvernight,
  MAX_BEND,
  overlappingCuts,
  scoreAction,
  shiftDate,
  subtree,
  type Tree,
  weatherForDate,
} from '../shared/tree.ts'

export type Tender = {id: string; name: string}
type Vote = Action & {name: string}
type SavedCut = Receipt & {action: Action}
type Streak = {date: string; count: number}
type NightVotes = {
  support: Record<string, number>
  cutters: Overnight['cutters']
}
export type Snapshot = {
  date: string
  firstDate: string
  tree: Tree
  brief: Brief
  lastNight: GrowthDiff | null
  nightVotes?: NightVotes
}

const stateKey = (subredditId: string) => `tree:${subredditId}:state`
const snapshotKey = (date: string) => `tree:${date}:snapshot`
const cutsKey = (date: string) => `tree:${date}:cuts`
const savedKey = (date: string, userId: string) => `tree:${date}:user:${userId}`
const streakKey = (userId: string) => `tree:streak:${userId}`
const hintKey = (userId: string) => `tree:hints:${userId}`
export const shareKey = (date: string, userId: string) =>
  `tree:${date}:shared:${userId}`
export const postDateKey = (postId: T3) => `tree:post-date:${postId}`

const parse = <T>(raw?: string | null): T | null =>
  raw ? JSON.parse(raw) : null
const closeTime = (date: string) => dayStart(date) + DAY_MS

function isOpen(date: string): boolean {
  const now = Date.now()
  return now >= dayStart(date) && now < closeTime(date)
}

async function getSnapshot(date: string): Promise<Snapshot | null> {
  return parse(await redis.get(snapshotKey(date)))
}

async function getHistory(snapshot: Snapshot): Promise<GrowthHistory | null> {
  if (!snapshot.lastNight) return null
  const previous = await getSnapshot(shiftDate(snapshot.date, -1))
  return previous ? {...snapshot.lastNight, tree: previous.tree} : null
}

async function getVotes(date: string): Promise<[string, Vote][]> {
  const votes = await redis.hGetAll(cutsKey(date))
  return Object.entries(votes).map(([id, raw]) => [id, JSON.parse(raw)])
}

function summarizeNight(
  tree: Tree,
  votes: Vote[],
  removed: string[],
): NightVotes {
  const support = cutSupport(tree, votes)
  const fallen = new Set(removed)
  const counts = new Map<string, number>()
  const cutters = new Map<string, string[]>()
  for (const {cutId, name} of votes) {
    counts.set(cutId, support.get(cutId) ?? 0)
    if (!fallen.has(cutId)) continue
    const names = cutters.get(cutId) ?? []
    names.push(name)
    names.sort()
    if (names.length > 3) names.pop()
    cutters.set(cutId, names)
  }
  return {
    support: Object.fromEntries(counts),
    cutters: Object.fromEntries(cutters),
  }
}

async function getOvernight(
  snapshot: Snapshot,
  userId?: string,
): Promise<Overnight | null> {
  const {nightVotes} = snapshot
  if (!snapshot.lastNight) return null
  const date = shiftDate(snapshot.date, -1)
  const [history, rawSaved, oldVotes] = await Promise.all([
    getHistory(snapshot),
    userId ? redis.get(savedKey(date, userId)) : undefined,
    nightVotes ? null : getVotes(date),
  ])
  if (!history) return null
  const summary =
    nightVotes ??
    summarizeNight(
      history.tree,
      oldVotes?.map(([, vote]) => vote) ?? [],
      history.removed,
    )
  const overnight: Overnight = {
    ...history,
    cutters: summary.cutters,
  }
  const saved = parse<SavedCut>(rawSaved)
  if (!saved) return overnight

  const {cutId, wire} = saved.action
  const supporting = summary.support[cutId] ?? 1
  const mine: OvernightMove = {
    cut: history.removed.includes(cutId)
      ? {fell: true, others: supporting - 1}
      : {
          fell: false,
          percent: Math.floor(
            (100 * supporting) / Math.max(1, history.tenders),
          ),
          threshold: nightVotes
            ? cutPercent(weatherForDate(date))
            : CUT_PERCENT,
        },
  }
  if (wire) {
    const before = history.tree.branches.find(
      branch => branch.id === wire.branchId,
    )
    const after = snapshot.tree.branches.find(
      branch => branch.id === wire.branchId,
    )
    const bend = after && before ? after.bend - before.bend : 0
    mine.wire = !after
      ? 'fell'
      : !bend
        ? 'unchanged'
        : bend * wire.angle > 0
          ? 'bent'
          : 'other-way'
  }
  return {...overnight, mine}
}

type Transaction = Awaited<ReturnType<typeof redis.watch>>

// The first queued command is always MSET, whose successful result is non-null.
async function commit(
  txn: Transaction,
  strings: Record<string, string>,
  vote?: {
    key: string
    fields: Record<string, string>
  },
): Promise<boolean> {
  let inMulti = false
  let finished = false
  try {
    await txn.multi()
    inMulti = true
    await txn.mSet(strings)
    if (vote) await txn.hSet(vote.key, vote.fields)
    const replies: unknown[] | null = await txn.exec()
    finished = true
    return replies?.[0] != null
  } finally {
    if (!finished) {
      if (inMulti) await txn.discard().catch(() => {})
      else await txn.unwatch().catch(() => {})
    }
  }
}

async function retry(attempt: number) {
  await delay(10 * (attempt + 1) + Math.random() * 25)
}

export async function advanceTree(
  subredditId: string,
  date: string,
): Promise<Snapshot> {
  const key = stateKey(subredditId)
  let conflicts = 0
  while (conflicts < 8) {
    const prior = parse<Snapshot>(await redis.get(key))
    if (prior?.date === date) return prior
    if (prior && prior.date > date) {
      const snapshot = await getSnapshot(date)
      if (!snapshot) throw new Error(`Missing One Tree snapshot for ${date}`)
      return snapshot
    }

    const txn = await redis.watch(
      ...(prior ? [key, cutsKey(prior.date)] : [key]),
    )
    let ready = false
    try {
      // Check the version after WATCH. A vote landing before EXEC invalidates this
      // rollover, and a rollover landing first invalidates an in-flight vote.
      const current = parse<Snapshot>(await redis.get(key))
      if (current?.date === prior?.date) {
        const nextDate = prior ? shiftDate(prior.date, 1) : date
        const firstDate = prior?.firstDate ?? date
        let tree: Tree
        let lastNight: GrowthDiff | null = null
        let nightVotes: NightVotes | undefined
        if (prior) {
          const votes = (await getVotes(prior.date)).map(([, vote]) => vote)
          const growth = growOvernight(prior.tree, votes, prior.date)
          tree = growth.tree
          lastNight = {
            tenders: votes.length,
            removed: growth.removed,
            buds: growth.buds,
          }
          nightVotes = summarizeNight(prior.tree, votes, growth.removed)
        } else {
          tree = createTree(`one-tree/${subredditId}/${firstDate}`)
        }
        const snapshot = {
          date: nextDate,
          firstDate,
          tree,
          brief: dailyBrief(tree, nextDate, prior?.brief),
          lastNight,
          nightVotes,
        }
        const serialized = JSON.stringify(snapshot)
        ready = true
        if (
          await commit(txn, {
            [key]: serialized,
            [snapshotKey(nextDate)]: serialized,
          })
        ) {
          if (nextDate === date) return snapshot
          conflicts = 0
          continue
        }
      }
    } finally {
      if (!ready) await txn.unwatch()
    }
    await retry(conflicts++)
  }
  throw new Error(`One Tree rollover contention for ${subredditId}`)
}

export async function getPreview(
  date: string,
  userId?: string,
): Promise<Preview | null> {
  const [snapshot, tenders, vote, rawStreak] = await Promise.all([
    getSnapshot(date),
    redis.hLen(cutsKey(date)),
    userId ? redis.get(savedKey(date, userId)) : undefined,
    userId ? redis.get(streakKey(userId)) : undefined,
  ])
  if (!snapshot) return null
  const lastNight = await getHistory(snapshot)
  const streak = parse<Streak>(rawStreak)
  return {
    date,
    tree: snapshot.tree,
    briefTitle: snapshot.brief.title,
    lastNight,
    tenders,
    open: isOpen(date),
    signedIn: Boolean(userId),
    played: Boolean(vote),
    streak:
      parse<SavedCut>(vote)?.streak ??
      (streak?.date === shiftDate(date, -1) ? streak.count : 0),
  }
}

async function getResult(
  snapshot: Snapshot,
  userId: string,
  saved: SavedCut,
): Promise<Result> {
  const {date, tree} = snapshot
  const tomorrowDate = shiftDate(date, 1)
  const [votes, next, shared] = await Promise.all([
    getVotes(date),
    isOpen(date) ? null : getSnapshot(tomorrowDate),
    redis.get(shareKey(date, userId)),
  ])
  const others = votes.filter(([id]) => id !== userId)
  const overlapping = overlappingCuts(tree, saved.action.cutId)
  const matches = others.filter(([, vote]) => overlapping.has(vote.cutId))
  const echoed = matches.length
  const peers = (echoed ? matches : others)
    .map(([, vote]) => vote.name)
    .sort()
    .slice(0, 3)
  const growth = next?.lastNight
    ? {...next.lastNight, tree: next.tree}
    : {
        ...growOvernight(
          tree,
          votes.map(([, vote]) => vote),
          date,
        ),
        tenders: votes.length,
      }
  return {
    score: saved.score,
    briefFit: Math.round(
      fitness(
        applyAction(tree, saved.action.cutId, saved.action.wire),
        snapshot.brief,
      ),
    ),
    streak: saved.streak,
    agreement: others.length
      ? Math.round((100 * echoed) / others.length)
      : null,
    echoed,
    peers,
    willRemove: growth.removed.includes(saved.action.cutId),
    community: {
      tenders: growth.tenders,
      tomorrow: growth.tree,
      tomorrowDate,
      removed: growth.removed,
      buds: growth.buds,
    },
    share: resultShareText(date, saved),
    shared: shared === 'posted',
  }
}

export async function getToday(
  date: string,
  userId?: string,
): Promise<Today | null> {
  const [snapshot, rawSaved, rawStreak] = await Promise.all([
    getSnapshot(date),
    userId ? redis.get(savedKey(date, userId)) : undefined,
    userId ? redis.get(streakKey(userId)) : undefined,
  ])
  if (!snapshot) return null
  const {tree, brief} = snapshot
  const saved = parse<SavedCut>(rawSaved)
  const streak = parse<Streak>(rawStreak)
  const open = isOpen(date)
  const [yesterday, activity, result, seen] = await Promise.all([
    getOvernight(snapshot, userId),
    open && userId && !saved ? getVotes(date) : redis.hLen(cutsKey(date)),
    userId && saved ? getResult(snapshot, userId, saved) : null,
    userId ? redis.hGetAll(hintKey(userId)) : null,
  ])
  return {
    date,
    tree,
    brief,
    yesterday,
    closesAt: closeTime(date),
    open,
    signedIn: Boolean(userId),
    firstVisit: !streak,
    seenHints: hints.filter(hint => seen?.[hint] === '1'),
    tenders: typeof activity === 'number' ? activity : activity.length,
    cutCounts: Object.fromEntries(
      countCuts(
        typeof activity === 'number'
          ? []
          : activity.filter(([id]) => id !== userId).map(([, vote]) => vote),
      ),
    ),
    streak:
      saved?.streak ??
      (streak?.date === shiftDate(date, -1) ? streak.count : 0),
    result,
  }
}

export async function recordHint(userId: string, hint: Hint) {
  await redis.hSet(hintKey(userId), {[hint]: '1'})
}

export async function getReceipt(
  date: string,
  userId: string,
): Promise<Receipt | null> {
  return parse(await redis.get(savedKey(date, userId)))
}

export class CutError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function validateAction(tree: Tree, input: unknown): Action {
  if (
    !input ||
    typeof input !== 'object' ||
    !('cutId' in input) ||
    typeof input.cutId !== 'string' ||
    !tree.branches.some(branch => branch.id === input.cutId)
  ) {
    throw new CutError(400, 'Choose a branch to prune.')
  }
  const action: Action = {cutId: input.cutId}
  if (!('wire' in input)) return action

  const {wire} = input
  if (
    !wire ||
    typeof wire !== 'object' ||
    !('branchId' in wire) ||
    typeof wire.branchId !== 'string' ||
    !('angle' in wire) ||
    typeof wire.angle !== 'number' ||
    !Number.isFinite(wire.angle) ||
    Math.abs(wire.angle) > MAX_BEND
  ) {
    throw new CutError(
      400,
      'Choose a surviving tip and bend it within the wire guide.',
    )
  }
  const tip = geometry(tree).some(
    branch => branch.tip && branch.id === wire.branchId,
  )
  if (!tip || subtree(tree, action.cutId).has(wire.branchId)) {
    throw new CutError(400, 'Choose a surviving tip to wire.')
  }
  action.wire = {branchId: wire.branchId, angle: wire.angle}
  return action
}

export async function submitCut(
  subredditId: string,
  date: string,
  tender: Tender,
  input: unknown,
): Promise<SubmitResponse> {
  const snapshot = await getSnapshot(date)
  if (!snapshot) throw new CutError(404, 'Tree not found.')

  const state = stateKey(subredditId)
  const saved = savedKey(date, tender.id)
  const streak = streakKey(tender.id)
  for (let attempt = 0; attempt < 8; attempt++) {
    const txn = await redis.watch(state, saved, streak)
    let ready = false
    try {
      const [rawState, rawSaved, rawStreak] = await redis.mGet([
        state,
        saved,
        streak,
      ])
      const prior = parse<SavedCut>(rawSaved)
      if (prior)
        return {
          accepted: false,
          result: await getResult(snapshot, tender.id, prior),
        }
      if (!isOpen(date) || parse<Snapshot>(rawState)?.date !== date) {
        throw new CutError(409, 'This day’s tending has closed.')
      }

      const action = validateAction(snapshot.tree, input)
      const previous = parse<Streak>(rawStreak)
      const count =
        previous?.date === shiftDate(date, -1) ? previous.count + 1 : 1
      const record = {
        action,
        score: scoreAction(snapshot.tree, snapshot.brief, action),
        streak: count,
      }
      if (!isOpen(date))
        throw new CutError(409, 'This day’s tending has closed.')
      ready = true
      if (
        await commit(
          txn,
          {
            [saved]: JSON.stringify(record),
            [streak]: JSON.stringify({date, count} satisfies Streak),
          },
          {
            key: cutsKey(date),
            fields: {
              [tender.id]: JSON.stringify({
                ...action,
                name: tender.name,
              } satisfies Vote),
            },
          },
        )
      ) {
        return {
          accepted: true,
          result: await getResult(snapshot, tender.id, record),
        }
      }
    } finally {
      if (!ready) await txn.unwatch()
    }
    await retry(attempt)
  }
  throw new Error(`One Tree vote contention for ${date}`)
}
