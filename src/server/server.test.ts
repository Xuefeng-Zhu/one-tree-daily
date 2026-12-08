import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {after, afterEach, before, beforeEach, mock, test} from 'node:test'
import {
  type Context,
  context,
  reddit,
  redis,
  runWithContext,
} from '@devvit/web/server'
import type {T1, T2, T3} from '@devvit/web/shared'
import {
  Endpoint,
  type Preview,
  type SubmitResponse,
  type Today,
} from '../shared/api.ts'
import {
  applyAction,
  fitness,
  geometry,
  growOvernight,
  rankedCuts,
} from '../shared/tree.ts'
import {onReq} from './server.ts'

const first = '2026-12-07'
const next = '2026-12-08'
const subredditId = 't5_garden'
const keys = new Map<string, {value: string; expiration?: number}>()
const hashes = new Map<string, Record<string, string>>()
const versions = new Map<string, number>()
let beforeExec: (() => Promise<void>) | undefined
let conflicts = 0

function write(key: string, value: string, expiration?: number) {
  keys.set(key, {value, expiration})
  versions.set(key, (versions.get(key) ?? 0) + 1)
}

function read(key: string) {
  const entry = keys.get(key)
  return entry && (entry.expiration ?? Infinity) > Date.now()
    ? entry.value
    : undefined
}

function writeStrings(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) write(key, value)
}

type PostInput = Parameters<typeof reddit.submitCustomPost>[0]
type CommentInput = Parameters<typeof reddit.submitComment>[0]
type TestPost = {
  id: T3
  url: string
  title: string
  authorName: string
  getPostData: () => Promise<PostInput['postData']>
}
const posts: TestPost[] = []
const comments: CommentInput[] = []
let pinned: T1 | undefined
let fallbackAuthor: boolean
let deleted: boolean
let lostPostResponse: boolean
let subscriptionFails: boolean
const subscriptions: (T2 | undefined)[] = []

const server = createServer(async (req, rsp) => {
  const name = req.headers['x-test-user']
  const userId: T2 | undefined =
    typeof name === 'string' &&
    ['Alice', 'Bob', 'Cara', 'Dev', 'Eve', 'Finn'].includes(name)
      ? `t2_${name.toLowerCase()}`
      : undefined
  const testContext: Context = {
    appName: 'one-tree',
    appSlug: 'one-tree',
    appVersion: '0.0.0',
    subredditId,
    subredditName: 'thegarden',
    postId: req.headers['x-test-post'] as T3 | undefined,
    userId,
    username: typeof name === 'string' && userId ? name : undefined,
    commentId: undefined,
    postData: undefined,
    loid: undefined,
    snoovatar: undefined,
    metadata: {},
  }
  await runWithContext(testContext, () => onReq(req, rsp))
})
let origin: string

before(async () => {
  mock.method(redis, 'get', async (key: string) => read(key))
  mock.method(redis, 'mGet', async (names: string[]) =>
    names.map(name => read(name) ?? null),
  )
  mock.method(
    redis,
    'set',
    async (
      key: string,
      value: string,
      options?: {nx?: boolean; expiration?: Date},
    ) => {
      if (options?.nx && read(key) !== undefined) return null
      write(key, value, options?.expiration?.getTime())
      return 'OK'
    },
  )
  mock.method(redis, 'del', async (key: string) => Number(keys.delete(key)))
  mock.method(redis, 'mSet', async (values: Record<string, string>) =>
    writeStrings(values),
  )
  mock.method(redis, 'hGetAll', async (key: string) => ({...hashes.get(key)}))
  mock.method(
    redis,
    'hSet',
    async (key: string, fields: Record<string, string>) => {
      hashes.set(key, {...hashes.get(key), ...fields})
      return Object.keys(fields).length
    },
  )
  mock.method(
    redis,
    'hLen',
    async (key: string) => Object.keys(hashes.get(key) ?? {}).length,
  )
  mock.method(redis, 'watch', async (...names: string[]) => {
    const expected = names.map(name => versions.get(name))
    const changes: (() => void)[] = []
    return {
      async multi() {},
      async mSet(values: Record<string, string>) {
        changes.push(() => writeStrings(values))
      },
      async hSet(key: string, fields: Record<string, string>) {
        changes.push(() => {
          hashes.set(key, {...hashes.get(key), ...fields})
          versions.set(key, (versions.get(key) ?? 0) + 1)
        })
      },
      async exec() {
        await beforeExec?.()
        if (!names.every((name, i) => versions.get(name) === expected[i])) {
          conflicts++
          return [null]
        }
        for (const change of changes) change()
        return ['OK', 1]
      },
      async discard() {},
      async unwatch() {},
    }
  })

  mock.method(reddit, 'submitCustomPost', async (options: PostInput) => {
    const number = posts.length + 1
    assert.equal(options.entry, 'default')
    assert.equal(options.runAs, 'APP')
    const post: TestPost = {
      title: options.title,
      id: `t3_tree${number}`,
      url: `https://www.reddit.com/comments/tree${number}/`,
      authorName: 'One-Tree',
      getPostData: async () => options.postData,
    }
    posts.push(post)
    if (lostPostResponse) throw new Error('Reddit response lost')
    return post
  })
  mock.method(reddit, 'getNewPosts', () => ({all: async () => posts}))
  mock.method(reddit, 'getComments', () => ({all: async () => []}))
  mock.method(reddit, 'subscribeToCurrentSubreddit', async () => {
    if (subscriptionFails) throw new Error('Reddit subscription unavailable')
    subscriptions.push(context.userId)
  })
  mock.method(reddit, 'submitComment', async (options: CommentInput) => {
    if (options.runAs === 'APP') {
      const id: T1 = `t1_scores${options.id}`
      return {
        id,
        distinguish: async (sticky: boolean) => {
          if (sticky) pinned = id
        },
      }
    }
    comments.push(options)
    return {
      authorId: fallbackAuthor ? 't2_app' : context.userId,
      delete: async () => {
        deleted = true
      },
    }
  })

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  mock.restoreAll()
  await new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()))
  })
})

beforeEach(() => {
  mock.timers.enable({apis: ['Date'], now: new Date(`${first}T10:00:00Z`)})
  keys.clear()
  hashes.clear()
  versions.clear()
  posts.length = 0
  comments.length = 0
  beforeExec = undefined
  conflicts = 0
  pinned = undefined
  fallbackAuthor = false
  deleted = false
  lostPostResponse = false
  subscriptionFails = false
  subscriptions.length = 0
})
afterEach(() => mock.timers.reset())

type Options = {user?: string; post?: T3; method?: string; payload?: unknown}
function request(
  path: string,
  {user = 'Alice', post = 't3_tree1', method = 'GET', payload}: Options = {},
) {
  return fetch(origin + path, {
    method,
    headers: {
      'x-test-user': user,
      'x-test-post': post,
      'Content-Type': 'application/json',
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  })
}

const install = () => request(Endpoint.OnAppInstall, {method: 'POST'})
const schedule = () => request(Endpoint.OnDailyTree, {method: 'POST'})
const menu = () => request(Endpoint.OnMenuNewPost, {method: 'POST'})
const cut = (payload: object, options?: Options) =>
  request(Endpoint.Result, {...options, method: 'POST', payload})
const share = () => request(Endpoint.Share, {method: 'POST'})
const today = async (options?: Options): Promise<Today> =>
  (await request(Endpoint.Today, options)).json()
const midnight = () => mock.timers.setTime(Date.parse(`${next}T00:00:00Z`))

test('install plants one tree and guests can watch', async () => {
  assert.equal((await install()).status, 200)
  assert.equal(posts[0]?.title, 'One Tree #1 — Mon Dec 7')
  assert.deepEqual(await posts[0]?.getPostData(), {oneTreeDate: first})
  assert.equal(pinned, 't1_scorest3_tree1')
  assert.ok(read(`tree:${subredditId}:state`))
  const response = await request(Endpoint.Preview, {user: 'Guest'})
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  const preview: Preview = await response.json()
  assert.equal(preview.signedIn, false)
  assert.equal(preview.tenders, 0)
  assert.equal(preview.lastNight, null)
  const view = await today({user: 'Guest'})
  assert.equal(view.open, true)
  assert.equal(view.result, null)
  assert.equal(view.yesterday, null)
  assert.deepEqual(view.tree, preview.tree)
  assert.equal((await cut({cutId: 'root-0'}, {user: 'Guest'})).status, 401)
})

test('cut previews count only exact branch picks by other tenders', async () => {
  await install()
  assert.deepEqual((await today()).cutCounts, {})
  assert.equal((await cut({cutId: 'root-0'})).status, 200)
  assert.equal((await cut({cutId: 'root-0'}, {user: 'Bob'})).status, 200)
  assert.equal((await cut({cutId: 'root-0-0'}, {user: 'Cara'})).status, 200)

  const view = await today({user: 'Dev'})
  assert.equal(view.tenders, 3)
  assert.deepEqual(view.cutCounts, {'root-0': 2, 'root-0-0': 1})
  assert.deepEqual((await today()).cutCounts, {})
})

test('only a real branch and a surviving wire tip are accepted, and scores come from the server', async () => {
  await install()
  const {tree, brief} = await today()
  const best = rankedCuts(tree, brief)[0]?.id
  assert.ok(best)
  for (const payload of [
    {},
    {cutId: 'missing'},
    {cutId: 'root-0', wire: {branchId: 'root-0-0-tip', angle: 0.1}},
    {cutId: 'root-0', wire: {branchId: 'root-1-0-tip', angle: 0.5}},
  ])
    assert.equal((await cut(payload)).status, 400)

  const {result, accepted}: SubmitResponse = await (
    await cut({cutId: best, score: 0, name: 'Visitor'})
  ).json()
  assert.equal(accepted, true)
  assert.equal(result.score, 100)
  assert.equal(
    result.briefFit,
    Math.round(fitness(applyAction(tree, best), brief)),
  )
  assert.equal((await (await request(Endpoint.Preview)).json()).streak, 1)
  assert.equal(result.agreement, null)
  assert.equal(result.community.tenders, 1)
  assert.deepEqual(result.peers, [])
  assert.ok(result.community.removed.includes(best))
  assert.equal(
    JSON.parse(hashes.get(`tree:${first}:cuts`)?.t2_alice ?? '').name,
    'Alice',
  )
  assert.deepEqual(await (await cut({cutId: 'root-0'})).json(), {
    result,
    accepted: false,
  })
})

test('concurrent submissions save one ranked cut and agreement counts actual peers', async () => {
  await install()
  let release: (() => void) | undefined
  beforeExec = async () => {
    if (release) {
      beforeExec = undefined
      release()
    } else {
      await new Promise<void>(resolve => {
        release = resolve
      })
    }
  }
  const responses = await Promise.all([
    cut({cutId: 'root-0'}),
    cut({cutId: 'root-0'}),
  ])
  const attempts: SubmitResponse[] = await Promise.all(
    responses.map(response => response.json()),
  )
  assert.deepEqual(attempts.map(entry => entry.accepted).sort(), [false, true])
  assert.equal(conflicts, 1)
  await cut({cutId: 'root-0-0'}, {user: 'Bob'})
  const {result} = await today()
  assert.equal(result?.community.tenders, 2)
  assert.equal(result?.agreement, 100)
  assert.deepEqual(result?.peers, ['Bob'])
})

test('midnight applies real votes and wire once, while past posts keep their own snapshots', async () => {
  await install()
  const original = await today()
  const tip = geometry(original.tree).find(
    branch => branch.tip && branch.socket !== 0,
  )
  assert.ok(tip)
  const {result: forecast}: SubmitResponse = await (
    await cut({cutId: 'root-0', wire: {branchId: tip.id, angle: 0.2}})
  ).json()
  midnight()
  assert.equal((await cut({cutId: 'root-0'}, {user: 'Bob'})).status, 409)
  await Promise.all([schedule(), menu(), install()])
  assert.equal(posts.length, 2)
  assert.equal(posts[1]?.title, 'One Tree #2 — Tue Dec 8')
  assert.equal((await menu()).status, 200)

  const view = await today({post: 't3_tree2'})
  assert.equal(view.date, next)
  assert.equal(view.streak, 1)
  assert.equal(view.tenders, 0)
  assert.deepEqual(view.tree, forecast.community.tomorrow)
  assert.deepEqual(view.yesterday, {
    tenders: 1,
    tree: original.tree,
    removed: forecast.community.removed,
    buds: forecast.community.buds,
    cutters: {'root-0': ['Alice']},
    mine: {cut: {fell: true, others: 0}, wire: 'bent'},
  })
  const preview: Preview = await (
    await request(Endpoint.Preview, {post: 't3_tree2', user: 'Guest'})
  ).json()
  assert.deepEqual(preview.tree, view.tree)
  assert.deepEqual(preview.lastNight, {
    tenders: 1,
    tree: original.tree,
    removed: forecast.community.removed,
    buds: forecast.community.buds,
  })
  assert.equal(
    view.tree.branches.find(branch => branch.id === tip.id)?.bend,
    0.2,
  )
  assert.deepEqual((await today()).tree, original.tree)
  assert.deepEqual((await today()).result, forecast)
  assert.deepEqual(await (await request(Endpoint.Next)).json(), {
    url: posts[1]?.url,
  })
  const cutId = view.tree.branches[0]?.id
  assert.ok(cutId)
  const {result}: SubmitResponse = await (
    await cut({cutId}, {post: 't3_tree2'})
  ).json()
  assert.equal(result.streak, 2)

  const key = `tree:${next}:snapshot`
  const legacy = JSON.parse(read(key) ?? '')
  delete legacy.nightVotes
  write(key, JSON.stringify(legacy))
  assert.deepEqual((await today({post: 't3_tree2'})).yesterday, view.yesterday)
})

test('the Frost reveal reports actual support, lost wires, and at most three names per cut', async () => {
  mock.timers.setTime(Date.parse('2026-12-09T10:00:00Z'))
  await install()
  const tip = geometry((await today()).tree).find(
    branch => branch.tip && branch.socket === 1,
  )
  assert.ok(tip)
  const response = await cut({
    cutId: 'root-0',
    wire: {branchId: tip.id, angle: 0.2},
  })
  const {result}: SubmitResponse = await response.json()
  assert.match(result.share, /^One Tree · 2026-12-09 · Frost\n/)
  assert.deepEqual(await (await share()).json(), {status: 'posted'})
  assert.deepEqual(comments, [{id: pinned, text: result.share, runAs: 'USER'}])

  for (const user of ['Eve', 'Dev', 'Cara', 'Bob']) {
    assert.equal((await cut({cutId: 'root-1'}, {user})).status, 200)
  }
  assert.equal((await cut({cutId: 'root-1-0'}, {user: 'Finn'})).status, 200)
  mock.timers.setTime(Date.parse('2026-12-10T00:00:00Z'))
  assert.equal((await schedule()).status, 200)

  const post = 't3_tree2'
  const alice = (await today({post})).yesterday
  assert.deepEqual(alice?.mine, {
    cut: {fell: false, percent: 16, threshold: 25},
    wire: 'fell',
  })
  assert.deepEqual(alice.cutters, {
    'root-1': ['Bob', 'Cara', 'Dev'],
    'root-1-0': ['Finn'],
  })
  assert.deepEqual(alice.buds, [])
  assert.deepEqual((await today({post, user: 'Bob'})).yesterday?.mine, {
    cut: {fell: true, others: 3},
  })
  assert.deepEqual((await today({post, user: 'Finn'})).yesterday?.mine, {
    cut: {fell: true, others: 4},
  })
  const guest = (await today({post, user: 'Guest'})).yesterday
  assert.equal(guest?.mine, undefined)
  assert.deepEqual(guest?.cutters, alice.cutters)
})

test('the reveal uses all tenders for the 34% threshold and reports canceled wire bends', async () => {
  await install()
  const tip = geometry((await today()).tree).find(
    branch => branch.tip && branch.socket === 5,
  )
  assert.ok(tip)
  assert.equal(
    (await cut({cutId: 'root-0', wire: {branchId: tip.id, angle: 0.2}})).status,
    200,
  )
  assert.equal(
    (
      await cut(
        {cutId: 'root-1', wire: {branchId: tip.id, angle: -0.2}},
        {user: 'Bob'},
      )
    ).status,
    200,
  )
  assert.equal((await cut({cutId: 'root-2'}, {user: 'Cara'})).status, 200)
  midnight()
  assert.equal((await schedule()).status, 200)
  const yesterday = (await today({post: 't3_tree2'})).yesterday
  assert.deepEqual(yesterday?.removed, [])
  assert.deepEqual(yesterday?.cutters, {})
  assert.deepEqual(yesterday?.mine, {
    cut: {fell: false, percent: 33, threshold: 34},
    wire: 'unchanged',
  })
})

test('opening after a missed day grows each version from the one shared tree', async () => {
  await install()
  const original = await today()
  const {result}: SubmitResponse = await (await cut({cutId: 'root-0'})).json()
  mock.timers.setTime(Date.parse('2026-12-09T00:00:00Z'))
  assert.equal((await schedule()).status, 200)
  assert.equal(posts.length, 2)
  assert.equal(posts[1]?.title, 'One Tree #3 — Wed Dec 9')

  const view = await today({post: 't3_tree2'})
  const quietGrowth = growOvernight(result.community.tomorrow, [], next)
  assert.deepEqual(view.yesterday?.tree, result.community.tomorrow)
  assert.equal(view.yesterday?.tenders, 0)
  assert.deepEqual(view.yesterday?.removed, [])
  assert.deepEqual(view.tree, quietGrowth.tree)
  assert.deepEqual((await today()).tree, original.tree)
})

test('rollover rejects a cut still in flight after the snapshot closes', async () => {
  await install()
  let enter: (() => void) | undefined
  let resume: (() => void) | undefined
  const entered = new Promise<void>(resolve => {
    enter = resolve
  })
  const resumed = new Promise<void>(resolve => {
    resume = resolve
  })
  beforeExec = async () => {
    beforeExec = undefined
    enter?.()
    await resumed
  }
  const pending = cut({cutId: 'root-0'})
  await entered
  try {
    midnight()
    await schedule()
  } finally {
    resume?.()
  }
  assert.equal((await pending).status, 409)
  assert.equal(conflicts, 1)
  assert.equal((await today({post: 't3_tree2'})).yesterday?.tenders, 0)
})

test('publication recovers the dated post if the submit response is lost', async () => {
  lostPostResponse = true
  assert.equal((await install()).status, 500)
  assert.equal(posts.length, 1)
  lostPostResponse = false
  mock.timers.setTime(Date.parse(`${first}T10:01:00Z`))
  assert.equal((await menu()).status, 200)
  assert.equal(posts.length, 1)
  assert.equal((await today()).date, first)
})

test('score sharing replies as the player and omits the cut, forecast, and brief', async () => {
  await install()
  assert.deepEqual(await (await share()).json(), {status: 'copy'})
  const {tree, brief} = await today()
  const cutId = rankedCuts(tree, brief)[0]?.id
  assert.ok(cutId)
  await cut({cutId})
  fallbackAuthor = true
  assert.deepEqual(await (await share()).json(), {status: 'copy'})
  assert.equal(deleted, true)
  comments.length = 0
  fallbackAuthor = false
  assert.deepEqual(await (await share()).json(), {status: 'posted'})
  assert.deepEqual(await (await share()).json(), {status: 'posted'})
  assert.deepEqual(comments, [
    {
      id: pinned,
      text: 'One Tree · 2026-12-07\n100/100 · 1-day streak',
      runAs: 'USER',
    },
  ])
  assert.equal((await today()).result?.shared, true)
})

test('unknown routes and wrong methods produce a JSON 404', async () => {
  for (const path of ['/', Endpoint.Result]) {
    const response = await request(path)
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), {error: 'Not found.'})
  }
})

test('completed or dismissed hints are remembered per tender', async () => {
  await install()
  const remember = (hint: unknown, user?: string) =>
    request(Endpoint.Hint, {method: 'POST', payload: hint, user})
  assert.deepEqual((await today()).seenHints, [])
  assert.equal((await remember('prune', 'Guest')).status, 401)
  assert.equal((await remember('unknown')).status, 400)
  const responses = await Promise.all([
    remember('prune'),
    remember('confirm'),
    remember('prune'),
  ])
  for (const response of responses)
    assert.deepEqual(await response.json(), {seen: true})
  assert.deepEqual((await today()).seenHints, ['prune', 'confirm'])
  assert.deepEqual((await today({user: 'Bob'})).seenHints, [])
})

test('joining subscribes the current tender and quietly allows a retry after failure', async () => {
  await install()
  const join = (user?: string) => request(Endpoint.Join, {method: 'POST', user})
  assert.equal((await join('Guest')).status, 401)
  subscriptionFails = true
  assert.deepEqual(await (await join()).json(), {joined: false})
  assert.deepEqual(subscriptions, [])
  subscriptionFails = false
  assert.deepEqual(await (await join()).json(), {joined: true})
  assert.deepEqual(subscriptions, ['t2_alice'])
})
