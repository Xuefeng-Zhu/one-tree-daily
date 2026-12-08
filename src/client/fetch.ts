import {
  Endpoint,
  type ErrorResponse,
  type Hint,
  type NextResponse,
  type Preview,
  type ShareResponse,
  type SubmitResponse,
  type Today,
} from '../shared/api.ts'
import type {Action} from '../shared/tree.ts'

async function request<T>(endpoint: string, init?: RequestInit): Promise<T> {
  const response = await fetch(endpoint, init)
  if (!response.ok) {
    const body: ErrorResponse | undefined = await response
      .json()
      .catch(() => undefined)
    throw new Error(body?.error ?? 'The garden is temporarily unavailable.')
  }
  return response.json()
}

export const getPreview = () => request<Preview>(Endpoint.Preview)
export const getToday = () => request<Today>(Endpoint.Today)
export const getNext = () => request<NextResponse>(Endpoint.Next)
export const postResult = () =>
  request<ShareResponse>(Endpoint.Share, {method: 'POST'})
export const joinSubreddit = () =>
  request<{joined: boolean}>(Endpoint.Join, {method: 'POST'})
export const postHint = (hint: Hint) =>
  request<{seen: boolean}>(Endpoint.Hint, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(hint),
    keepalive: true,
  })
export const submitResult = (action: Action) =>
  request<SubmitResponse>(Endpoint.Result, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(action),
  })
