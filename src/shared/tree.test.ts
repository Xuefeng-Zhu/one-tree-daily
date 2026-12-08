import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  type Action,
  createTree,
  dailyBrief,
  geometry,
  growOvernight,
  rankedCuts,
  scoreAction,
  shiftDate,
  subtree,
} from './tree.ts'

const date = '2026-12-07'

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
