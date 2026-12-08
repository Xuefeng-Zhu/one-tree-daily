import {context, reddit, redis} from '@devvit/web/server'
import type {T1, T3} from '@devvit/web/shared'
import {resultShareText, type ShareResponse} from '../shared/api.ts'
import {getReceipt, shareKey} from './db.ts'

const prompt =
  'Share your One Tree score and streak as a reply here. Keep your cut a surprise.'
type ScoreThread = {id: T1; pinned: boolean}

export async function ensureScoreThread(postId: T3): Promise<T1 | null> {
  const key = `tree:score-thread:${postId}`
  async function read(): Promise<ScoreThread | null> {
    const raw = await redis.get(key)
    return raw ? JSON.parse(raw) : null
  }

  const existing = await read()
  if (existing?.pinned) return existing.id
  const lock = `${key}:lock`
  const claimed = await redis.set(lock, '1', {
    nx: true,
    expiration: new Date(Date.now() + 45_000),
  })
  if (!claimed) return null

  const saved = await read()
  if (saved?.pinned) return saved.id
  // On a retry, recover the same prompt if it was created before a write failed.
  const comment = saved
    ? await reddit.getCommentById(saved.id)
    : ((await reddit.getComments({postId, depth: 1, limit: 30}).all()).find(
        item =>
          item.parentId === postId &&
          item.body === prompt &&
          item.authorName.toLowerCase() === context.appSlug.toLowerCase(),
      ) ??
      (await reddit.submitComment({id: postId, text: prompt, runAs: 'APP'})))
  await redis.set(
    key,
    JSON.stringify({id: comment.id, pinned: false} satisfies ScoreThread),
  )
  await comment.distinguish(true)
  await redis.set(
    key,
    JSON.stringify({id: comment.id, pinned: true} satisfies ScoreThread),
  )
  return comment.id
}

export async function shareReceipt(
  postId: T3,
  date: string,
  userId: string,
): Promise<ShareResponse> {
  const receipt = await getReceipt(date, userId)
  if (!receipt) return {status: 'copy'}

  const key = shareKey(date, userId)
  const claimed = await redis.set(key, 'posting', {
    nx: true,
    expiration: new Date(Date.now() + 45_000),
  })
  if (!claimed)
    return {status: (await redis.get(key)) === 'posted' ? 'posted' : 'copy'}

  let posted = false
  try {
    const parent = await ensureScoreThread(postId)
    if (!parent) return {status: 'copy'}
    const comment = await reddit.submitComment({
      id: parent,
      text: resultShareText(date, receipt),
      runAs: 'USER',
    })
    const matches = comment.authorId
      ? comment.authorId === userId
      : Boolean(
          context.username &&
            comment.authorName.toLowerCase() === context.username.toLowerCase(),
        )
    if (!matches) {
      // In unapproved builds, Reddit can fall back to the app account.
      await comment.delete()
      return {status: 'copy'}
    }
    posted = true
    await redis.set(key, 'posted')
    return {status: 'posted'}
  } catch (error) {
    console.error('One Tree could not post a receipt', {postId, error})
    return {status: posted ? 'posted' : 'copy'}
  } finally {
    if (!posted) await redis.del(key).catch(() => {})
  }
}
