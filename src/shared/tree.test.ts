import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import {
  type Action,
  applyAction,
  createTree,
  dailyBrief,
  fitness,
  geometry,
  growOvernight,
  random,
  rankedCuts,
  scoreAction,
  shiftDate,
  subtree,
  weatherForDate,
} from './tree.ts'

const date = '2026-12-07'

test('briefs and tree snapshots through December 8 retain the archived values', () => {
  const tree = createTree('one-tree/t5_garden/2026-12-07')
  const growth = growOvernight(tree, [{cutId: 'root-0'}], date)
  const brief = dailyBrief(tree, date)
  const digest = (value: object) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex')
  assert.equal(
    digest({tree, brief}),
    '88e30ac250475255ecf0b49215a7175962c43f1fe3b3e2be6ab5abd94c4cc975',
  )
  assert.equal(
    digest({
      tree: growth.tree,
      brief: dailyBrief(growth.tree, '2026-12-08', brief),
    }),
    'eb2fb3ba9ecf31da70b43bec6c709024e7c4bd3f4477adcdc6e9823347949ad9',
  )
})

test('60 daily briefs from December 9 rotate and have a visibly improving cut', () => {
  let tree = createTree('one-tree/t5_garden/2026-12-07')
  let previous = dailyBrief(tree, '2026-12-08')
  const kinds: string[] = []
  for (let offset = 0; offset < 60; offset++) {
    const day = shiftDate('2026-12-09', offset)
    const brief = dailyBrief(tree, day, previous)
    assert.notEqual(brief.kind, previous.kind, day)
    const best = rankedCuts(tree, brief)[0]
    assert.ok(best, day)
    assert.ok(
      Math.round(fitness(applyAction(tree, best.id), brief)) >
        Math.round(fitness(tree, brief)),
      day,
    )
    kinds.push(brief.kind)
    tree = growOvernight(tree, offset % 3 ? [{cutId: best.id}] : [], day).tree
    previous = brief
  }
  for (let start = 0; start <= kinds.length - 7; start++) {
    assert.ok(
      new Set(kinds.slice(start, start + 7)).size >= 3,
      `week starting ${start}`,
    )
  }
})

test('pre-weather rollover matches the archived growth, including its seeded bud', () => {
  const growth = growOvernight(
    createTree('one-tree/legacy'),
    [
      {cutId: 'root-0', wire: {branchId: 'root-1-0-tip', angle: 0.2}},
      {cutId: 'root-0'},
      {cutId: 'root-4'},
    ],
    date,
  )
  assert.equal(weatherForDate(date), null)
  const digest = createHash('sha256')
    .update(JSON.stringify(growth))
    .digest('hex')
  assert.equal(
    digest,
    '257c2f0149a81215915bb5a4ef70f768f41d971097ed74127416903788847f17',
  )
})

test('weather is date-seeded and never repeats on adjacent days, even when the wind changes direction', () => {
  const dates = Array.from({length: 730}, (_, i) => shiftDate(date, i + 1))
  const weather = dates.map(weatherForDate)
  assert.deepEqual(weather.slice(0, 5), [
    'bloom',
    'frost',
    'bloom',
    'rain',
    'frost',
  ])
  assert.deepEqual(dates.toReversed().map(weatherForDate), weather.toReversed())
  assert.deepEqual(
    new Set(weather),
    new Set(['wind-left', 'wind-right', 'frost', 'bloom', 'rain', 'calm']),
  )
  const kind = (entry?: (typeof weather)[number]) => entry?.split('-')[0]
  assert.ok(weather.every((entry, i) => kind(entry) !== kind(weather[i + 1])))
})

test('frost lowers the threshold to 25%, keeps wire bends, and delays growth until the thaw', () => {
  const tree = createTree('one-tree/frost')
  const tip = geometry(tree).find(branch => branch.tip && branch.socket === 5)
  assert.ok(tip)
  const votes = [
    {cutId: 'root-0', wire: {branchId: tip.id, angle: 0.2}},
    {cutId: 'root-1'},
    {cutId: 'root-2'},
    {cutId: 'root-3'},
  ]
  const frost = growOvernight(tree, votes, '2026-12-09')
  assert.ok(votes.every(({cutId}) => frost.removed.includes(cutId)))
  assert.deepEqual(growOvernight(tree, votes, '2026-12-17').removed, [])
  assert.deepEqual(frost.buds, [])
  assert.equal(
    frost.tree.branches.find(branch => branch.id === tip.id)?.bend,
    0.2,
  )
  const dormant = growOvernight(
    {branches: tree.branches.slice(0, 1)},
    votes,
    '2026-12-09',
  )
  assert.deepEqual(dormant.tree.branches, [])
  assert.equal(dailyBrief(dormant.tree, '2026-12-10').title, 'Rest day')
  assert.ok(growOvernight(dormant.tree, [], '2026-12-10').buds.length > 0)
})

test('bloom extends surviving tips farther than calm', () => {
  const tree = createTree('one-tree/bloom')
  const bloom = growOvernight(tree, [], '2026-12-08')
  const calm = growOvernight(tree, [], '2026-12-17')
  const tips = new Set(
    geometry(tree)
      .filter(branch => branch.tip)
      .map(branch => branch.id),
  )
  const calmLengths = new Map(
    calm.tree.branches.map(branch => [branch.id, branch.length]),
  )
  const lengths = bloom.tree.branches.filter(branch => tips.has(branch.id))
  assert.ok(
    lengths.every(
      branch => branch.length >= (calmLengths.get(branch.id) ?? Infinity),
    ),
  )
  assert.ok(
    lengths.some(
      branch => branch.length > (calmLengths.get(branch.id) ?? Infinity),
    ),
  )
})

test('rain adds one extra bud to each tip with room, even at an already full canopy', () => {
  const tree = createTree('one-tree/rain')
  assert.ok(tree.branches.length > 34)
  const growth = growOvernight(tree, [], '2026-12-11')
  const tips = geometry(tree).filter(branch => branch.tip)
  const extra = geometry(growth.tree).filter(branch =>
    growth.buds.includes(branch.id),
  )
  assert.ok(extra.length > 0)
  const parents = new Set(extra.map(branch => branch.parent))
  assert.equal(parents.size, extra.length)
  for (const tip of tips) {
    // These tips have room in any direction, even after regular extension.
    if (tip.x > 45 && tip.x < 315 && tip.y > 49 && tip.y < 203)
      assert.ok(parents.has(tip.id))
  }
  for (const bud of extra) {
    assert.ok(tips.some(tip => tip.id === bud.parent))
    assert.ok(bud.x >= 29 && bud.x <= 331 && bud.y >= 33 && bud.y <= 219)
  }
})

test('both winds pull the same seeded bud headings toward the stated direction', () => {
  for (const [day, side] of [
    ['2026-12-13', 1],
    ['2026-12-16', -1],
  ] as const) {
    const rng = random(`${day}/growth`)
    const sockets = [-2.95, -0.04, -2.83, -0.32, -2.68, -0.89, -1.95]
      .map((angle, socket) => ({angle, socket, order: rng()}))
      .sort((a, b) => a.order - b.order)
    const growth = growOvernight({branches: []}, [], day)
    assert.equal(growth.buds.length, 3)
    for (const [i, bud] of growth.tree.branches.entries()) {
      const socket = sockets[i]
      assert.ok(socket && bud.socket === socket.socket)
      const calmHeading = socket.angle + (rng() - 0.5) * 0.32
      assert.ok(side * (Math.cos(bud.angle) - Math.cos(calmHeading)) > 0)
      // Skip the length, curve, and leaf draws.
      rng()
      rng()
      rng()
    }
  }
})

test('the same seeded tree and votes produce 180 deterministic snapshots and bounded scores', () => {
  let tree = createTree('one-tree/test')
  assert.deepEqual(tree, createTree('one-tree/test'))
  const briefKinds = new Set<string>()
  for (let step = 0; step < 180; step++) {
    const day = shiftDate(date, step)
    const ids = new Set<string>()
    for (const branch of geometry(tree)) {
      assert.ok(!ids.has(branch.id))
      assert.ok(branch.parent === null || ids.has(branch.parent))
      assert.ok(
        [branch.x, branch.y, branch.cx, branch.cy, branch.bend].every(
          Number.isFinite,
        ),
      )
      ids.add(branch.id)
    }
    const brief = dailyBrief(tree, day)
    assert.deepEqual(brief, dailyBrief(tree, day))
    briefKinds.add(brief.kind)
    const best = rankedCuts(tree, brief)[0]
    assert.ok(best && best.gain > 0, `an improving cut exists on ${day}`)
    assert.equal(scoreAction(tree, brief, {cutId: best.id}), 100)

    const votes = step % 3 ? [{cutId: best.id}] : []
    const growth = growOvernight(tree, votes, day)
    assert.deepEqual(growth, growOvernight(tree, votes, day))
    const nextIds = new Set(growth.tree.branches.map(branch => branch.id))
    assert.ok(growth.removed.every(id => !nextIds.has(id)))
    assert.ok(growth.buds.every(id => nextIds.has(id)))
    tree = growth.tree
  }
  assert.deepEqual(briefKinds, new Set(['light', 'moon', 'eave', 'balance']))
})

test('overnight uses a minimum of one vote, rounds the 34% threshold up, and inherits support', () => {
  const tree = createTree('one-tree/threshold')
  const root = 'root-0'
  const child = 'root-0-0'
  assert.deepEqual(growOvernight(tree, [], date).removed, [])
  assert.ok(growOvernight(tree, [{cutId: root}], date).removed.includes(root))

  const votes: Action[] = [{cutId: root}, {cutId: child}, {cutId: 'root-2'}]
  const {removed} = growOvernight(tree, votes, date)
  assert.ok(!removed.includes(root))
  assert.ok([...subtree(tree, child)].every(id => removed.includes(id)))

  const tip = geometry(tree).find(branch => branch.tip && branch.socket === 3)
  assert.ok(tip)
  const wired: Action[] = [
    {cutId: root, wire: {branchId: tip.id, angle: 0.3}},
    {cutId: root, wire: {branchId: tip.id, angle: 0.1}},
    {cutId: child},
  ]
  const growth = growOvernight(tree, wired, date)
  assert.ok([...subtree(tree, root)].every(id => growth.removed.includes(id)))
  assert.equal(
    growth.tree.branches.find(branch => branch.id === tip.id)?.bend,
    0.2,
  )
  assert.deepEqual(growth, growOvernight(tree, wired.toReversed(), date))
})
