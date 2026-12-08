export const WIDTH = 360
export const HEIGHT = 318
export const CUT_PERCENT = 34
const FROST_CUT_PERCENT = 25
export const WEATHER_START = '2026-12-08'

const weatherKinds = ['wind', 'frost', 'bloom', 'rain', 'calm'] as const
export type Weather =
  | Exclude<(typeof weatherKinds)[number], 'wind'>
  | 'wind-left'
  | 'wind-right'

export type Point = [number, number]
export type Branch = {
  id: string
  parent: string | null
  socket: number
  depth: number
  angle: number
  length: number
  bend: number
  curve: number
  leaf: number
}
export type Tree = {branches: Branch[]}
export type PlacedBranch = Branch & {
  heading: number
  x0: number
  y0: number
  x: number
  y: number
  cx: number
  cy: number
  tip: boolean
}
export type Wire = {branchId: string; angle: number}
export type Action = {cutId: string; wire?: Wire}
type Goal =
  | {kind: 'light'; side: -1 | 1}
  | {kind: 'moon'; x: number; y: number; radius: number}
  | {kind: 'eave'; y: number}
  | {kind: 'balance'}
export type Brief = Goal & {title: string; description: string}
export const MAX_BEND = 0.36

const trunk: Point[] = [
  [181, 249],
  [174, 230],
  [159, 209],
  [161, 186],
  [180, 163],
  [187, 140],
  [181, 119],
  [190, 100],
]

// Attachment points and the first gesture of each branch in the silhouette.
const sockets = [
  {anchor: 2, angle: -2.95, length: 38, spread: -1},
  {anchor: 3, angle: -0.04, length: 45, spread: 1},
  {anchor: 4, angle: -2.83, length: 39, spread: -1},
  {anchor: 5, angle: -0.32, length: 36, spread: 1},
  {anchor: 6, angle: -2.68, length: 28, spread: -1},
  {anchor: 7, angle: -0.89, length: 29, spread: 1},
  {anchor: 7, angle: -1.95, length: 25, spread: -1},
]

export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value))

export function random(seed: string) {
  let state = 2166136261
  for (const character of seed) {
    state = Math.imul(state ^ character.charCodeAt(0), 16777619)
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), state | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function shiftDate(date: string, days: number) {
  const day = new Date(`${date}T00:00:00.000Z`)
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

export function weatherForDate(date: string): Weather | null {
  if (date < WEATHER_START) return null
  const day = Date.parse(`${date}T00:00:00Z`) / 86_400_000
  const draw = (seed: string) => random(`${seed}/weather`)()
  const sample = draw(date)
  let kind = weatherKinds[Math.floor(sample * weatherKinds.length)]
  if (day % 2) {
    // Even days keep their draw. Odd days exclude both neighbors' draws.
    const before = Math.floor(draw(shiftDate(date, -1)) * weatherKinds.length)
    const after = Math.floor(draw(shiftDate(date, 1)) * weatherKinds.length)
    const choices = weatherKinds.filter(
      (_, index) => index !== before && index !== after,
    )
    kind = choices[Math.floor(sample * choices.length)]
  }
  if (kind === 'wind')
    return random(`${date}/wind`)() < 0.5 ? 'wind-left' : 'wind-right'
  return kind ?? 'calm'
}

export const weatherNotes = {
  'wind-left': {label: 'Wind left', note: 'New buds lean left tonight.'},
  'wind-right': {label: 'Wind right', note: 'New buds lean right tonight.'},
  frost: {
    label: 'Frost',
    note: `Cuts need ${FROST_CUT_PERCENT}% support. No new buds tonight.`,
  },
  bloom: {label: 'Bloom day', note: 'Surviving tips grow farther tonight.'},
  rain: {label: 'Rain', note: 'Each tip with room gets an extra bud tonight.'},
  calm: {label: 'Calm', note: ''},
} satisfies Record<Weather, {label: string; note: string}>

export function cutPercent(weather: Weather | null) {
  return weather === 'frost' ? FROST_CUT_PERCENT : CUT_PERCENT
}

function makeBranch(
  id: string,
  parent: string | null,
  socket: number,
  depth: number,
  angle: number,
  length: number,
  rng: () => number,
): Branch {
  return {
    id,
    parent,
    socket,
    depth,
    angle,
    length,
    bend: 0,
    curve: (rng() - 0.5) * 0.36,
    leaf: 0.7 + rng() * 0.54,
  }
}

export function createTree(seed: string): Tree {
  const rng = random(`${seed}/roots`)
  const branches: Branch[] = []
  sockets.forEach(({angle, length, spread}, socket) => {
    const id = `root-${socket}`
    const heading = angle + (rng() - 0.5) * 0.15
    branches.push(
      makeBranch(
        id,
        null,
        socket,
        1,
        heading,
        length * (0.9 + rng() * 0.2),
        rng,
      ),
    )
    const fan = socket > 4 ? 2 : 3
    for (let arm = 0; arm < fan; arm++) {
      const child = `${id}-${arm}`
      const turn = spread * (-0.43 + arm * 0.37) + (rng() - 0.5) * 0.18
      const reach = (socket > 4 ? 14 : 23) + rng() * 12
      branches.push(makeBranch(child, id, socket, 2, turn, reach, rng))
      if (arm !== 1 || rng() > 0.4) {
        branches.push(
          makeBranch(
            `${child}-tip`,
            child,
            socket,
            3,
            spread * (rng() * 0.54 - 0.61),
            12 + rng() * 8,
            rng,
          ),
        )
      }
    }
  })
  return {branches}
}

export function geometry(tree: Tree): PlacedBranch[] {
  const parents = new Set(tree.branches.map(branch => branch.parent))
  const placed = new Map<string, PlacedBranch>()
  for (const branch of tree.branches) {
    const parent =
      branch.parent === null ? undefined : placed.get(branch.parent)
    const socket = sockets[branch.socket]
    const point = parent
      ? ([parent.x, parent.y] as Point)
      : socket && trunk[socket.anchor]
    if (!point) throw new Error(`Unknown branch attachment: ${branch.id}`)
    const [x0, y0] = point
    const heading = (parent?.heading ?? 0) + branch.angle + branch.bend
    const dx = Math.cos(heading) * branch.length
    const dy = Math.sin(heading) * branch.length
    placed.set(branch.id, {
      ...branch,
      heading,
      x0,
      y0,
      x: x0 + dx,
      y: y0 + dy,
      cx: x0 + dx * 0.49 - dy * branch.curve,
      cy: y0 + dy * 0.49 + dx * branch.curve,
      tip: !parents.has(branch.id),
    })
  }
  return [...placed.values()]
}

export function branchPoint(branch: PlacedBranch, t: number): Point {
  const front = (1 - t) ** 2
  const mid = 2 * t * (1 - t)
  return [
    front * branch.x0 + mid * branch.cx + t * t * branch.x,
    front * branch.y0 + mid * branch.cy + t * t * branch.y,
  ]
}

export function subtree(tree: Tree, id?: string): Set<string> {
  const included = new Set<string>()
  for (const branch of tree.branches) {
    if (
      branch.id === id ||
      (branch.parent !== null && included.has(branch.parent))
    )
      included.add(branch.id)
  }
  return included
}

export function applyAction(
  tree: Tree,
  cutId?: string,
  wire?: Wire | null,
): Tree {
  const removed = subtree(tree, cutId)
  return {
    branches: tree.branches
      .filter(branch => !removed.has(branch.id))
      .map(branch => {
        if (branch.id !== wire?.branchId) return branch
        return {...branch, bend: clamp(branch.bend + wire.angle, -0.55, 0.55)}
      }),
  }
}

const briefs = {
  light: {
    title: 'Follow the light',
    line: (side: -1 | 1) =>
      'Shape the canopy toward the light on the ' +
      (side === -1 ? 'left.' : 'right.'),
  },
  moon: {
    title: 'Make room for the moon',
    line: () => 'Clear the foliage in front of the moon.',
  },
  eave: {
    title: 'Under the eaves',
    line: () => 'Prune the foliage above the roofline.',
  },
  balance: {
    title: 'Find the balance',
    line: () => 'Even out the canopy on the left and right.',
  },
}

export function assessFit(tree: Tree, brief: Goal) {
  const tips = geometry(tree).filter(branch => branch.tip)
  let penalty = 0
  let weight = 0
  let left = 0
  let right = 0
  for (const tip of tips) {
    weight += tip.leaf
    const offset = (tip.x - 181) / 75
    if (brief.kind === 'light') {
      penalty += tip.leaf * Math.max(0, -brief.side * offset + 0.12) * 0.9
    } else if (brief.kind === 'moon') {
      const distance = Math.hypot(tip.x - brief.x, tip.y - brief.y)
      penalty +=
        tip.leaf * Math.max(0, 1 - distance / (brief.radius + 17)) * 1.65
    } else if (brief.kind === 'eave') {
      penalty += tip.leaf * Math.max(0, (brief.y - tip.y + 9) / 32)
    } else {
      left += tip.leaf * Math.max(0, -offset)
      right += tip.leaf * Math.max(0, offset)
    }
  }
  if (brief.kind === 'balance') penalty = Math.abs(left - right)
  const canopyCost = Math.max(0, 10 - weight) * 0.16 + 1.5 / (1 + weight)
  return {fit: 100 / (1 + (penalty + canopyCost) / 9), left, right}
}

export function fitness(tree: Tree, brief: Goal) {
  return assessFit(tree, brief).fit
}

export function rankedCuts(tree: Tree, brief: Goal) {
  const before = fitness(tree, brief)
  return tree.branches
    .map(branch => ({
      id: branch.id,
      gain: fitness(applyAction(tree, branch.id), brief) - before,
    }))
    .sort((a, b) => b.gain - a.gain || a.id.localeCompare(b.id))
}

const BRIEF_ROTATION_START = '2026-12-09'
const briefRotation = ['light', 'moon', 'eave', 'balance'] as const

export function dailyBrief(tree: Tree, date: string, previous?: Brief): Brief {
  const rng = random(`${date}/brief`)
  const tips = geometry(tree).filter(branch => branch.tip)
  const side = rng() < 0.5 ? -1 : 1
  const moonTip = tips[Math.floor(rng() * tips.length)]
  if (!moonTip)
    return {
      kind: 'balance',
      title: 'Rest day',
      description: 'The tree has no branches to tend today.',
    }
  const highest = tips.reduce(
    (top, tip) => (tip.y < top.y ? tip : top),
    moonTip,
  )
  const candidates: Goal[] = [
    {kind: 'light', side},
    {
      kind: 'moon',
      x: clamp(moonTip.x + (rng() - 0.5) * 14, 52, 308),
      y: clamp(moonTip.y + 2, 43, 172),
      radius: 34,
    },
    {kind: 'eave', y: highest.y + 13},
    {kind: 'balance'},
  ]
  const offset = Math.floor(rng() * candidates.length)
  const ordered = candidates.slice(offset).concat(candidates.slice(0, offset))
  const brief =
    date < BRIEF_ROTATION_START
      ? (ordered.find(
          candidate => (rankedCuts(tree, candidate)[0]?.gain ?? 0) > 0,
        ) ?? ({kind: 'eave', y: highest.y + 37} as const))
      : rotatingGoal(tree, date, candidates, tips, moonTip, previous)
  const {title, line} = briefs[brief.kind]
  return {
    ...brief,
    title,
    description: line(brief.kind === 'light' ? brief.side : 1),
  }
}

function rotatingGoal(
  tree: Tree,
  date: string,
  candidates: Goal[],
  tips: PlacedBranch[],
  moonTip: PlacedBranch,
  previous?: Brief,
): Goal {
  const day = (Date.parse(date) - Date.parse(BRIEF_ROTATION_START)) / 86_400_000
  const start = day % briefRotation.length
  // Alternate the pairs of goals. The previous kind handles the archived handoff.
  const alternateIndex = (start + 2) % briefRotation.length
  const order = [briefRotation[start], briefRotation[alternateIndex]]
  const priorKind = previous?.title === 'Rest day' ? undefined : previous?.kind
  const pool = candidates.filter(
    goal => order.includes(goal.kind) && goal.kind !== priorKind,
  )
  const preferred = pool.find(goal => goal.kind === order[0])
  const alternate = pool.find(goal => goal.kind === order[1])
  for (const goal of [preferred, alternate]) {
    if (!goal) continue
    const before = fitness(tree, goal)
    const best = rankedCuts(tree, goal)[0]
    if (Math.round(before + (best?.gain ?? 0)) > Math.round(before)) return goal
  }

  // Sparse canopies need a stronger target to outweigh the cost of losing foliage.
  if (
    (order.includes('eave') && priorKind !== 'eave') ||
    priorKind === 'moon'
  ) {
    return {kind: 'eave', y: Math.max(...tips.map(tip => tip.y)) + 48}
  }
  const reach = Math.max(
    ...tips.map(tip => Math.hypot(tip.x - moonTip.x, tip.y - moonTip.y)),
  )
  return {
    kind: 'moon',
    x: moonTip.x,
    y: moonTip.y,
    radius: Math.max(34, reach * 4),
  }
}

export function scoreAction(tree: Tree, brief: Brief, action: Action): number {
  const before = fitness(tree, brief)
  const bestGain = rankedCuts(tree, brief)[0]?.gain ?? 0
  const gain =
    fitness(applyAction(tree, action.cutId, action.wire), brief) - before
  return bestGain > 0 ? Math.round(clamp(gain / bestGain, 0, 1) * 100) : 0
}

export function overlappingCuts(tree: Tree, cutId: string): Set<string> {
  const overlap = subtree(tree, cutId)
  const byId = new Map(tree.branches.map(branch => [branch.id, branch]))
  let parent = byId.get(cutId)?.parent
  while (parent) {
    overlap.add(parent)
    parent = byId.get(parent)?.parent
  }
  return overlap
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? 0
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2
}

export function countCuts(votes: Action[]) {
  const direct = new Map<string, number>()
  for (const {cutId} of votes) direct.set(cutId, (direct.get(cutId) ?? 0) + 1)
  return direct
}

export function cutSupport(tree: Tree, votes: Action[]) {
  const direct = countCuts(votes)
  const support = new Map<string, number>()
  for (const {id, parent} of tree.branches) {
    const inherited = parent === null ? 0 : (support.get(parent) ?? 0)
    support.set(id, (direct.get(id) ?? 0) + inherited)
  }
  return support
}

function leanWithWind(angle: number, wind: number) {
  if (!wind) return angle
  const along = Math.cos(angle)
  const across = Math.sin(angle)
  return angle + Math.atan2(-wind * across, 1 + wind * along)
}

function hasBudRoom(x: number, y: number) {
  return x >= 29 && x <= 331 && y >= 33 && y <= 219
}

export function growOvernight(tree: Tree, votes: Action[], date: string) {
  const weather = weatherForDate(date)
  const removed: string[] = []
  const support = cutSupport(tree, votes)
  const wireVotes = new Map<string, number[]>()
  for (const vote of votes) {
    if (vote.wire) {
      const {branchId, angle} = vote.wire
      const angles = wireVotes.get(branchId)
      if (angles) angles.push(angle)
      else wireVotes.set(branchId, [angle])
    }
  }
  const threshold = Math.max(
    1,
    Math.ceil((votes.length * cutPercent(weather)) / 100),
  )
  let branches: Branch[] = []
  for (const branch of tree.branches) {
    if ((support.get(branch.id) ?? 0) >= threshold) {
      removed.push(branch.id)
    } else {
      const bends = wireVotes.get(branch.id)
      const bend = bends
        ? clamp(branch.bend + median(bends), -0.55, 0.55)
        : branch.bend
      branches.push({...branch, bend})
    }
  }

  const buds: string[] = []
  if (weather === 'frost') return {tree: {branches}, removed, buds}
  const bloom = weather === 'bloom' ? 2 : 0
  const wind =
    weather === 'wind-left' ? -0.45 : weather === 'wind-right' ? 0.45 : 0
  const survivors = {branches}
  const rng = random(`${date}/growth`)
  const extended = new Map(
    geometry(survivors).map(branch => {
      const x = branch.x + Math.cos(branch.heading) * 2
      const y = branch.y + Math.sin(branch.heading) * 2
      const room = x > 33 && x < 327 && y > 40 && y < 212
      const length =
        branch.tip && room
          ? Math.max(
              branch.length,
              Math.min(
                branch.length + 0.7 + rng() * 1.9 + bloom,
                (branch.depth === 1 ? 48 : 38) + bloom,
              ),
            )
          : branch.length
      return [branch.id, length]
    }),
  )
  branches = branches.map(branch => ({
    ...branch,
    length: extended.get(branch.id) ?? branch.length,
  }))
  const rainTips =
    weather === 'rain' ? geometry({branches}).filter(branch => branch.tip) : []
  const occupied = new Set(branches.map(branch => branch.socket))
  const occupiedFeet = new Set(
    branches
      .filter(branch => branch.parent === null)
      .map(branch => branch.socket),
  )
  const spots = sockets
    .map((socket, index) => ({...socket, index, order: rng()}))
    .filter(socket => !occupiedFeet.has(socket.index))
    .sort((a, b) => a.order - b.order)
  const vacant = branches.length < 16 ? 3 : 1
  for (const socket of spots.slice(0, vacant)) {
    const id = `${date}-bud-${socket.index}`
    const angle = leanWithWind(socket.angle + (rng() - 0.5) * 0.32, wind)
    branches.push(
      makeBranch(id, null, socket.index, 1, angle, 12 + rng() * 9, rng),
    )
    buds.push(id)
  }

  const children = new Map<string | null, number>()
  for (const branch of branches) {
    children.set(branch.parent, (children.get(branch.parent) ?? 0) + 1)
  }
  const newShoots = geometry({branches})
    .map(branch => ({...branch, order: rng()}))
    .filter(
      branch =>
        occupied.has(branch.socket) &&
        branch.depth < 3 &&
        (children.get(branch.id) ?? 0) < 2,
    )
    .sort((a, b) => a.order - b.order)
  const shootAngles = new Map<string, number>()
  for (const parent of newShoots.slice(
    0,
    Math.max(0, Math.min(2, 34 - branches.length)),
  )) {
    const id = `${date}-shoot-${buds.length}`
    const turn =
      (parent.socket % 2 ? 1 : -1) *
      ((children.get(parent.id) ?? 0) ? 0.45 : -0.28)
    const turnWithVariation = turn + (rng() - 0.5) * 0.29
    const bend = wind
      ? leanWithWind(parent.heading + turnWithVariation, wind) - parent.heading
      : turnWithVariation
    const length = 8 + rng() * 6
    const x = parent.x + Math.cos(parent.heading + bend) * length
    const y = parent.y + Math.sin(parent.heading + bend) * length
    if (!hasBudRoom(x, y)) continue
    branches.push(
      makeBranch(
        id,
        parent.id,
        parent.socket,
        parent.depth + 1,
        bend,
        length,
        rng,
      ),
    )
    buds.push(id)
    shootAngles.set(parent.id, bend)
  }
  for (const parent of rainTips) {
    // Rain shoots turn up and away from a regular shoot at the same tip.
    const ordinary = shootAngles.get(parent.id)
    const direction =
      ordinary !== undefined
        ? ordinary > 0
          ? -1
          : 1
        : parent.socket % 2
          ? 1
          : -1
    const heading = parent.heading + direction * (0.35 + rng() * 0.18)
    const angle = Math.atan2(Math.sin(heading) - 0.8, Math.cos(heading))
    const length = 8 + rng() * 5
    const x = parent.x + Math.cos(angle) * length
    const y = parent.y + Math.sin(angle) * length
    if (!hasBudRoom(x, y)) continue
    const id = `${date}-rain-${buds.length}`
    branches.push(
      makeBranch(
        id,
        parent.id,
        parent.socket,
        parent.depth + 1,
        angle - parent.heading,
        length,
        rng,
      ),
    )
    buds.push(id)
  }
  return {tree: {branches}, removed, buds}
}
