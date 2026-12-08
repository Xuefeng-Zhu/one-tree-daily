import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit, type TaskResponse} from '@devvit/web/server'
import type {TriggerResponse, UiResponse} from '@devvit/web/shared'
import {
  Endpoint,
  type ErrorResponse,
  hints,
  type NextResponse,
  utcDate,
} from '../shared/api.ts'
import {CutError, getPreview, getToday, recordHint, submitCut} from './db.ts'
import {createDailyPost, dateForPost, getDailyPost} from './posts.ts'
import {ensureScoreThread, shareReceipt} from './share.ts'

export async function onReq(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  try {
    await route(req, rsp)
  } catch (error) {
    if (error instanceof CutError) return fail(rsp, error.status, error.message)
    console.error('One Tree request failed', {
      method: req.method,
      url: req.url,
      error,
    })
    if (!rsp.headersSent)
      fail(rsp, 500, 'The garden is temporarily unavailable.')
  }
}

async function route(req: IncomingMessage, rsp: ServerResponse): Promise<void> {
  const path = req.url?.split('?', 1)[0]
  switch (`${req.method} ${path}`) {
    case `GET ${Endpoint.Preview}`: {
      const {date} = await postContext()
      const preview = await getPreview(date, context.userId)
      if (!preview) return fail(rsp, 404, 'Tree not found.')
      return writeJson(rsp, preview)
    }
    case `GET ${Endpoint.Today}`: {
      const {date} = await postContext()
      const today = await getToday(date, context.userId)
      if (!today) return fail(rsp, 404, 'Tree not found.')
      return writeJson(rsp, today)
    }
    case `POST ${Endpoint.Result}`: {
      const {date} = await postContext()
      const {userId, username, subredditId} = context
      if (!userId) return fail(rsp, 401, 'Log in to play.')
      const name = username ?? (await reddit.getCurrentUsername())
      if (!name) return fail(rsp, 401, 'Log in to play.')
      const action = await readJson(req, 'Invalid tending.')
      return writeJson(
        rsp,
        await submitCut(subredditId, date, {id: userId, name}, action),
      )
    }
    case `POST ${Endpoint.Share}`: {
      const {postId, date} = await postContext()
      const {userId} = context
      if (!userId) return fail(rsp, 401, 'Log in to post your result.')
      return writeJson(rsp, await shareReceipt(postId, date, userId))
    }
    case `POST ${Endpoint.Join}`: {
      await postContext()
      if (!context.userId) return fail(rsp, 401, 'Log in to join.')
      try {
        await reddit.subscribeToCurrentSubreddit()
        return writeJson(rsp, {joined: true})
      } catch {
        return writeJson(rsp, {joined: false})
      }
    }
    case `POST ${Endpoint.Hint}`: {
      await postContext()
      if (!context.userId) return fail(rsp, 401, 'Log in to play.')
      const value = await readJson(req, 'Invalid hint.')
      const hint = hints.find(entry => entry === value)
      if (!hint) return fail(rsp, 400, 'Invalid hint.')
      await recordHint(context.userId, hint)
      return writeJson(rsp, {seen: true})
    }
    case `GET ${Endpoint.Next}`: {
      const post = await getDailyPost(utcDate())
      return writeJson<NextResponse>(rsp, {
        url: post?.id !== context.postId ? (post?.url ?? null) : null,
      })
    }
    case `POST ${Endpoint.OnMenuNewPost}`: {
      const post = await openEdition()
      if (!post) {
        return writeJson<UiResponse>(rsp, {
          showToast: {text: 'Today’s tree is opening. Try again in a moment.'},
        })
      }
      return writeJson<UiResponse>(rsp, {
        showToast: {text: 'Today’s tree is open.', appearance: 'success'},
        navigateTo: post.url,
      })
    }
    case `POST ${Endpoint.OnAppInstall}`:
      await openEdition()
      return writeJson<TriggerResponse>(rsp, {})
    case `POST ${Endpoint.OnDailyTree}`:
      await openEdition()
      return writeJson<TaskResponse>(rsp, {status: 'ok'})
    default:
      return fail(rsp, 404, 'Not found.')
  }
}

async function openEdition() {
  const post = await createDailyPost()
  if (post) {
    await ensureScoreThread(post.id).catch(error => {
      console.error('One Tree could not pin the score thread', {
        postId: post.id,
        error,
      })
    })
  }
  return post
}

async function postContext() {
  const {postId} = context
  const date = postId && (await dateForPost(postId))
  if (!postId || !date) throw new CutError(404, 'Tree not found.')
  return {postId, date}
}

async function readJson(req: IncomingMessage, error: string): Promise<unknown> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes <= 1024) chunks.push(chunk)
  }
  if (bytes > 1024) throw new CutError(400, error)
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new CutError(400, error)
  }
}

function fail(rsp: ServerResponse, status: number, error: string) {
  writeJson<ErrorResponse>(rsp, {error}, status)
}

function writeJson<T>(rsp: ServerResponse, json: T, status = 200): void {
  const body = JSON.stringify(json)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  })
  rsp.end(body)
}
