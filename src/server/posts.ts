import {context, reddit, redis} from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {DAY_MS, dayStart, utcDate} from '../shared/api.ts'
import {advanceTree, postDateKey} from './db.ts'

export type DailyPost = {id: T3; url: string}
type Publication = DailyPost | {pending: true}

const publicationKey = (date: string) => `tree:${date}:post`
const titleFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})

async function publication(date: string): Promise<Publication | null> {
  const raw = await redis.get(publicationKey(date))
  return raw ? JSON.parse(raw) : null
}

export async function getDailyPost(date: string): Promise<DailyPost | null> {
  const record = await publication(date)
  return record && 'id' in record ? record : null
}

export async function dateForPost(postId: T3): Promise<string | null> {
  const date =
    (await redis.get(postDateKey(postId))) ?? context.postData?.oneTreeDate
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? date
    : null
}

export async function createDailyPost(
  date = utcDate(),
): Promise<DailyPost | null> {
  const {appSlug, subredditId, subredditName} = context
  const snapshot = await advanceTree(subredditId, date)
  const existing = await getDailyPost(date)
  if (existing) return existing

  // Keep the lease past Devvit's request lifetime. A retry can recover a post
  // that Reddit created before a response or Redis write was lost.
  const claimed = await redis.set(`tree:${date}:publish-lock`, '1', {
    nx: true,
    expiration: new Date(Date.now() + 45_000),
  })
  if (!claimed) return getDailyPost(date)

  const key = publicationKey(date)
  const record = await publication(date)
  if (record && 'id' in record) return record
  const edition =
    Math.round((dayStart(date) - dayStart(snapshot.firstDate)) / DAY_MS) + 1
  const title = `One Tree #${edition} — ${titleFormat.format(dayStart(date)).replace(',', '')}`
  let post: DailyPost | undefined

  if (record?.pending) {
    const recent = await reddit.getNewPosts({subredditName, limit: 100}).all()
    for (const candidate of recent) {
      if (
        candidate.title !== title ||
        candidate.authorName.toLowerCase() !== appSlug.toLowerCase()
      )
        continue
      const data = await candidate.getPostData()
      if (data?.oneTreeDate !== date) continue
      post = {id: candidate.id, url: candidate.url}
      break
    }
  }

  if (!post) {
    await redis.set(key, JSON.stringify({pending: true} satisfies Publication))
    const created = await reddit.submitCustomPost({
      subredditName,
      runAs: 'APP',
      entry: 'default',
      title,
      postData: {oneTreeDate: date},
      textFallback: {
        text: 'One subreddit, one bonsai. Make one cut a day and watch what grows overnight.',
      },
    })
    post = {id: created.id, url: created.url}
  }

  await redis.mSet({[key]: JSON.stringify(post), [postDateKey(post.id)]: date})
  return post
}
