import type {Overnight} from '../shared/api.ts'
import {
  type Brief,
  branchPoint,
  clamp,
  geometry,
  HEIGHT,
  type PlacedBranch,
  type Point,
  random,
  type Tree,
  type Weather,
  WIDTH,
} from '../shared/tree.ts'

export type CutMark = {id: string; t: number}
type Paint = string | CanvasGradient
type BranchStyle = {
  still?: boolean
  fall?: number
  falling?: Set<string>
  alpha?: (id: string) => number
  ghost?: Set<string>
  cutHeat?: ReadonlyMap<string, number>
  wireId?: string
  tips?: Set<string> | null
  mark?: CutMark | null
  buds?: Set<string> | null
  flowers?: boolean
}
type Scene = BranchStyle & {
  tree: Tree
  brief?: Brief
  winter?: boolean
  spotlight?: {mark: CutMark; tool: 'prune' | 'wire'; inPlace?: boolean}
  weather?: Weather | null
  yesterday?: Overnight
}
type Animation = {
  start: number
  duration: number
  removed: Set<string>
  leaves: ReturnType<typeof makeLeaves>
} & (
  | {kind: 'snip'}
  | {
      kind: 'replay'
      older: PlacedBranch[]
      buds: Set<string>
      previous: Map<string, PlacedBranch>
      labels: {anchor: Point; text: string}[]
    }
)

export const REPLAY_MS = 3000
export const SNIP_MS = 580
const foliage = new Map<string, HTMLCanvasElement>()
const turning = 0.002
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const easeOut = (t: number) => 1 - (1 - t) ** 3
let paper: HTMLCanvasElement | undefined
let pot: HTMLCanvasElement | undefined

function canvasContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D is unavailable')
  return ctx
}

function scratch(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvasContext(canvas)
}

function ellipse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  color: Paint,
) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  ctx.fill()
}

function paintPath(
  ctx: CanvasRenderingContext2D,
  commands: string,
  color: Paint,
  lineWidth?: number,
) {
  const path = new Path2D(commands)
  if (lineWidth) {
    ctx.strokeStyle = color
    ctx.lineWidth = lineWidth
    ctx.stroke(path)
  } else {
    ctx.fillStyle = color
    ctx.fill(path)
  }
}

function makeBackdrop() {
  const ctx = scratch(WIDTH * 2, HEIGHT * 2)
  ctx.scale(2, 2)
  const wash = ctx.createRadialGradient(174, 113, 12, 174, 113, 225)
  wash.addColorStop(0, '#f5eedb')
  wash.addColorStop(0.65, '#ede5d0')
  wash.addColorStop(1, '#e8dec4')
  ctx.fillStyle = wash
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  const sky = ctx.createLinearGradient(0, 190, 0, 261)
  sky.addColorStop(0, '#85927200')
  sky.addColorStop(0.5, '#85927227')
  sky.addColorStop(1, '#85927200')
  paintPath(
    ctx,
    'M0 223 Q24 208 43 214 Q61 226 85 213 Q103 204 123 214 Q141 225 173 219 Q220 222 246 205 Q268 192 294 211 Q310 217 329 204 Q349 197 360 201 L360 265 L0 265Z',
    sky,
  )
  paintPath(
    ctx,
    'M0 237 Q32 231 60 234 Q92 235 111 226 Q143 219 170 228 Q209 239 253 232 Q293 219 360 225 L360 262 L0 262Z',
    '#79836909',
  )

  const rng = random('mulberry paper')
  for (let i = 0; i < 20500; i++) {
    const x = rng() * WIDTH
    const y = rng() * HEIGHT
    ctx.fillStyle = i % 2 ? '#64492813' : '#fffffa32'
    ctx.fillRect(x, y, 0.3 + rng() * 0.85, 0.2 + rng() * 0.5)
  }
  for (let i = 0; i < 145; i++) {
    const x = rng() * WIDTH
    const y = rng() * HEIGHT
    paintPath(
      ctx,
      `M${x} ${y} q1 0.4 ${1 + rng() * 2} -0.15`,
      '#78684d19',
      0.37,
    )
  }
  return ctx.canvas
}

function makePot() {
  const ctx = scratch(332, 144)
  ctx.scale(2, 2)
  ctx.translate(-97, -231)
  const shadow = ctx.createRadialGradient(184, 291, 1, 184, 291, 71)
  shadow.addColorStop(0, '#3937224f')
  shadow.addColorStop(1, '#39372200')
  ctx.save()
  ctx.translate(0, 291 * 0.81)
  ctx.scale(1, 0.19)
  ellipse(ctx, 184, 291, 77, 65, shadow)
  ctx.restore()

  paintPath(
    ctx,
    'M130 276 Q184 273 237 276 L230 290 Q227 294 217 292 L212 285 Q177 291 149 285 L145 292 Q133 295 130 288Z',
    '#323e34',
  )
  const glaze = ctx.createLinearGradient(113, 252, 239, 288)
  glaze.addColorStop(0, '#354a3f')
  glaze.addColorStop(0.22, '#6b8172')
  glaze.addColorStop(0.46, '#526e60')
  glaze.addColorStop(0.76, '#375c51')
  glaze.addColorStop(1, '#294940')
  const bowl =
    'M111 251 Q116 272 132 283 Q175 297 228 282 Q242 275 249 251 Q210 262 183 260 Q146 260 111 251Z'
  paintPath(ctx, bowl, glaze)
  paintPath(
    ctx,
    'M114 258 Q129 282 178 282 Q223 283 243 268 Q237 279 228 282 Q174 298 132 283 Q119 275 114 258Z',
    '#2c504659',
  )
  paintPath(ctx, 'M120 259 Q172 274 241 259', '#aeb9a982', 1.05)
  paintPath(
    ctx,
    'M126 270 Q178 285 235 269 M135 280 Q180 291 226 279',
    '#b4bd9a55',
    0.55,
  )
  paintPath(
    ctx,
    'M127 272 Q178 287 232 272 M137 282 Q182 292 224 281',
    '#21392b7d',
    0.7,
  )

  const rng = random('celadon glaze')
  ctx.save()
  ctx.clip(new Path2D(bowl))
  for (let i = 0; i < 570; i++) {
    const x = 111 + rng() * 139
    const y = 250 + rng() * 49
    ellipse(
      ctx,
      x,
      y,
      0.18 + rng() * 0.7,
      0.17 + rng() * 0.42,
      i % 3 ? '#e2d8b02c' : '#1b302f50',
    )
  }
  ctx.restore()
  ellipse(ctx, 180, 249, 70, 13, '#394f43')
  ellipse(ctx, 180, 247, 68, 11, '#91a08a')
  ellipse(ctx, 180, 247, 63, 8.3, '#554e3a')
  ellipse(ctx, 181, 249, 57, 5.5, '#625b40')
  for (let i = 0; i < 201; i++) {
    const x = 120 + rng() * 120
    const spread = Math.sqrt(Math.max(0, 1 - ((x - 180) / 62) ** 2))
    const y = 247 + (rng() - 0.5) * 15 * spread
    ellipse(
      ctx,
      x,
      y,
      0.2 + rng() * 1.2,
      0.18 + rng() * 0.48,
      ['#877954', '#ada678', '#3e4536', '#71805a'][i % 4] ?? '#877954',
    )
  }
  paintPath(ctx, 'M111 249 Q171 269 248 250', '#c6c5a6a5', 0.8)
  return ctx.canvas
}

const colors = [
  ['#233c31', '#365747', '#4a6952', '#729072', '#9da77a'],
  ['#2d4534', '#456047', '#617f55', '#809562', '#a4a774'],
  ['#304238', '#3f6352', '#5c8069', '#799a78', '#9fb78b'],
  ['#354437', '#51674a', '#6a8156', '#929c66', '#b0aa73'],
] as const

function paintSnow(ctx: CanvasRenderingContext2D) {
  paintPath(
    ctx,
    'M112 247 Q117 244 124 245 Q129 244 133 247 Q126 247 120 250 Q114 250 112 247Z',
    '#f8f5e8',
  )
  paintPath(
    ctx,
    'M221 247 Q225 244 231 245 Q242 244 248 248 Q243 250 238 249 Q232 246 225 249Z',
    '#faf7eb',
  )
  paintPath(
    ctx,
    'M130 253 Q137 251 141 255 Q136 256 131 255Z M215 254 Q220 251 226 252 Q225 254 215 254Z',
    '#e5e8da',
  )
}

const skyMarks = Array.from({length: 15}, (_, i) => {
  const rng = random(`weather ink/${i}`)
  return {x: rng() * WIDTH, y: 29 + rng() * 161, size: 3 + rng() * 4}
})

function movingWeather(weather: Scene['weather']) {
  return (
    weather === 'wind-left' || weather === 'wind-right' || weather === 'rain'
  )
}

function paintWeather(
  ctx: CanvasRenderingContext2D,
  weather: Scene['weather'],
  seconds: number,
) {
  if (weather === 'wind-left' || weather === 'wind-right') {
    const side = weather === 'wind-right' ? 1 : -1
    for (const {x, y, size} of skyMarks.slice(0, 9)) {
      const span = WIDTH + 24
      const drift =
        ((((x + side * seconds * (14 + size)) % span) + span) % span) - 12
      ctx.save()
      ctx.translate(drift, y + 6 * Math.sin(seconds + x))
      ctx.rotate(side * (0.26 + 0.4 * Math.sin(seconds * 1.6 + y)))
      ctx.scale(side, 1)
      paintPath(
        ctx,
        `M0 0 Q${size * 0.6} -4 ${size} -1 Q${size * 0.5} 2 0 0Z`,
        '#76794e9e',
      )
      paintPath(ctx, 'M-9 1 Q-5 -1 -2 0', '#95855e65', 0.65)
      ctx.restore()
    }
  } else if (weather === 'rain') {
    for (const {x, y, size} of skyMarks) {
      const drop = 24 + ((y + seconds * (22 + size * 2)) % 190)
      paintPath(ctx, `M${x} ${drop} l-2 ${size + 2}`, '#59757165', 0.9)
    }
  } else if (weather === 'frost') {
    for (const {x, y} of skyMarks.slice(0, 9))
      paintPath(ctx, `M${x - 2} ${y} h4 M${x} ${y - 3} v6`, '#768e879c', 0.65)
  }
}

function paintFlowers(
  ctx: CanvasRenderingContext2D,
  branch: PlacedBranch,
  size: number,
) {
  for (const [i, x] of [-12, 1, 9].entries()) {
    const y = branch.y - (i === 1 ? 10 : 5) * size
    const center = branch.x + x * size
    for (let petal = 0; petal < 5; petal++) {
      const turn = (petal / 5) * Math.PI * 2 + branch.curve * 6
      ellipse(
        ctx,
        center + Math.cos(turn) * 1.8,
        y + Math.sin(turn) * 1.8,
        1.45,
        1.4,
        '#d1a094',
      )
    }
    ellipse(ctx, center, y, 1.02, 1.02, '#f8ddb1')
  }
}

function leafStamp(id: string) {
  const cached = foliage.get(id)
  if (cached) return cached
  const ctx = scratch(124, 80)
  ctx.scale(2, 2)
  const rng = random(`${id}/leaves`)
  const palette = colors[Math.floor(rng() * colors.length)] ?? colors[0]
  for (let i = 0; i < 48; i++) {
    const x = 9 + rng() * 44
    const y = 21 + (rng() - 0.5) * Math.sqrt(1 - ((x - 31) / 23) ** 2) * 19
    ellipse(
      ctx,
      x,
      y,
      2.7 + rng() * 6,
      1.5 + rng() * 3.4,
      palette[y > 22 ? 0 : 1],
    )
  }
  for (let i = 0; i < 106; i++) {
    const x = 5 + rng() * 52
    const arch = Math.sqrt(Math.max(0, 1 - ((x - 31) / 27) ** 2))
    const y = 19 + (rng() - 0.5) * arch * 24
    const reach = 1.6 + rng() * 5
    const color =
      y < 18 ? 2 + (rng() > 0.43 ? 1 : 0) : 1 + (rng() > 0.64 ? 1 : 0)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate((rng() - 0.5) * 1.17)
    paintPath(
      ctx,
      `M0 0 Q${reach * 0.41} -2.8 ${reach} -0.45 Q${reach * 0.77} 1.6 0 0Z`,
      palette[color] ?? palette[0],
    )
    if (i % 7 === 0)
      paintPath(ctx, `M0 0 l${reach * 0.7} -0.4`, `${palette[4]}c1`, 0.51)
    ctx.restore()
  }
  foliage.set(id, ctx.canvas)
  return ctx.canvas
}

function guidePath(
  ctx: CanvasRenderingContext2D,
  brief: Brief | undefined,
  above: boolean,
) {
  if (!brief) return
  ctx.save()
  ctx.lineWidth = 0.85
  ctx.lineCap = 'round'
  ctx.font = '9px Georgia, serif'
  const red = '#97523b'
  const faint = '#97523bc7'
  if (brief.kind === 'moon') {
    if (!above) {
      const glow = ctx.createRadialGradient(
        brief.x,
        brief.y,
        2,
        brief.x,
        brief.y,
        brief.radius + 17,
      )
      glow.addColorStop(0, '#fff8d4')
      glow.addColorStop(0.62, '#eecf8fbc')
      glow.addColorStop(1, '#eecf8f00')
      ellipse(ctx, brief.x, brief.y, brief.radius + 17, brief.radius + 17, glow)
    }
    ctx.setLineDash(above ? [3, 4] : [])
    ctx.strokeStyle = above ? '#8b462e' : '#a27746c2'
    ctx.lineWidth = above ? 1.1 : 0.9
    ctx.beginPath()
    ctx.arc(brief.x, brief.y, brief.radius, 0, Math.PI * 2)
    ctx.stroke()
  } else if (above && brief.kind === 'eave') {
    const line = `M20 ${brief.y} H340`
    ctx.setLineDash([5, 4])
    paintPath(ctx, line, '#fff5dcbd', 2.7)
    paintPath(ctx, line, faint, 1.1)
    ctx.setLineDash([])
    paintPath(
      ctx,
      `M20 ${brief.y + 5} v-5 l9 -7 M340 ${brief.y + 5} v-5 l-9 -7`,
      red,
      1.1,
    )
  } else if (!above && brief.kind === 'balance') {
    ctx.setLineDash([3, 4])
    paintPath(ctx, 'M181 33 V239 M80 215 H280', faint, 0.85)
    ctx.setLineDash([])
    paintPath(
      ctx,
      'M80 211 v8 M280 211 v8 M113 215 l5 -3 m-5 3 l5 3 M247 215 l-5 -3 m5 3 l-5 3',
      red,
      0.85,
    )
  } else if (!above && brief.kind === 'light') {
    const x = brief.side === -1 ? 46 : 314
    const light = ctx.createRadialGradient(x, 64, 1, x, 64, 104)
    light.addColorStop(0, '#f2c77e9c')
    light.addColorStop(1, '#f2c77e00')
    ellipse(ctx, x, 64, 104, 104, light)
    ctx.save()
    ctx.translate(x, 64)
    paintPath(ctx, 'M-8 0 H8 M0 -8 V8 M-5 -5 L5 5 M-5 5 L5 -5', red, 0.8)
    ctx.scale(brief.side, 1)
    ctx.setLineDash([3, 4])
    paintPath(ctx, 'M-83 41 Q-53 17 -15 9', faint, 1)
    ctx.setLineDash([])
    paintPath(ctx, 'M-21 6 l6 3 l-3 5', red, 0.85)
    ctx.restore()
    ctx.textAlign = 'center'
    ctx.fillStyle = '#6e3a29'
    ctx.fillText('LIGHT', x, 47)
  }
  ctx.restore()
}

function paintTrunk(ctx: CanvasRenderingContext2D) {
  const outline =
    'M166 248 C175 243 166 235 163 230 C154 220 150 215 151 203 C152 184 154 182 165 174 C184 157 183 145 181 135 C174 119 184 105 190 97 Q194 100 191 105 C185 114 182 122 188 135 C194 151 186 168 173 181 C164 190 166 201 167 208 C173 226 188 238 195 247 L206 251 C195 253 189 252 181 249 C177 251 159 252 148 251Z'
  const bark = ctx.createLinearGradient(149, 226, 196, 220)
  bark.addColorStop(0, '#383f32')
  bark.addColorStop(0.52, '#544b38')
  bark.addColorStop(1, '#383b30')
  paintPath(ctx, outline, bark)
  ctx.save()
  ctx.clip(new Path2D(outline))
  paintPath(
    ctx,
    'M161 248 C183 239 146 224 158 200 C158 183 176 178 184 159 C197 138 177 131 184 116 L191 99',
    '#a08a60',
    2.2,
  )
  paintPath(
    ctx,
    'M178 247 C173 234 158 223 162 209 C163 202 161 187 172 180 M184 249 C176 229 162 225 161 216 M160 225 C155 218 154 211 156 205 M171 176 Q185 164 187 150 M183 120 q-2 7 2 13',
    '#beaa7e9b',
    0.75,
  )
  paintPath(
    ctx,
    'M154 250 Q178 244 170 234 M164 205 Q169 196 169 188 M176 173 q9 -10 10 -17',
    '#252f26',
    1.1,
  )
  ctx.restore()
}

function swayBranch(branch: PlacedBranch, phase: number) {
  const sway = (y: number) =>
    Math.sin(phase + y * 0.027) * Math.max(0, (237 - y) / 140) * 0.95
  return {
    ...branch,
    x0: branch.x0 + sway(branch.y0),
    x: branch.x + sway(branch.y),
    cx: branch.cx + sway(branch.cy),
  }
}

function paintCoil(
  ctx: CanvasRenderingContext2D,
  branch: PlacedBranch,
  selected: boolean,
) {
  const radius = [0, 4.8, 3.3, 2.5][branch.depth] ?? 2.5
  const dx = -Math.sin(branch.heading)
  const dy = Math.cos(branch.heading)
  const points = []
  for (let i = 0; i <= 48; i++) {
    const [x, y] = branchPoint(branch, 0.16 + (i / 48) * 0.76)
    const curl = Math.sin((i / 48) * Math.PI * 7) * radius
    points.push([x + dx * curl, y + dy * curl])
  }
  const path = points
    .map(([x, y], i) => `${(i ? 'L' : 'M') + x} ${y}`)
    .join(' ')
  paintPath(ctx, path, selected ? '#704330' : '#614d36', selected ? 2.25 : 1.55)
  paintPath(ctx, path, selected ? '#e2a16d' : '#b39460', selected ? 1.25 : 0.8)
}

const scissorsPath = new Path2D(
  'M-2 0 5-5 M-2 0 5 5 M-2 0-3-1 M-2 0-3 1 M-3-1 a2 2 0 1 0-3-2 a2 2 0 0 0 3 2 M-3 1 a2 2 0 1 0-3 2 a2 2 0 0 0 3-2',
)

function paintScissors(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
) {
  ellipse(ctx, x, y, radius, radius, '#fcf2dc')
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(radius / 9, radius / 9)
  ctx.strokeStyle = '#8d422f'
  ctx.lineWidth = 1.3
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(0, 0, 8.35, 0, Math.PI * 2)
  ctx.stroke()
  ctx.stroke(scissorsPath)
  ctx.restore()
}

function paintBranches(
  ctx: CanvasRenderingContext2D,
  branches: PlacedBranch[],
  phase: number,
  view: BranchStyle,
) {
  const styled = branches.map(branch => {
    const placed = view.still ? branch : swayBranch(branch, phase)
    const drop = view.falling?.has(branch.id) ? (view.fall ?? 0) ** 2 * 21 : 0
    return {
      ...placed,
      y0: placed.y0 + drop,
      y: placed.y + drop,
      cy: placed.cy + drop,
      alpha: view.alpha?.(branch.id) ?? 1,
    }
  })
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const branch of styled) {
    ctx.globalAlpha = branch.alpha * (view.ghost?.has(branch.id) ? 0.28 : 1)
    const width = [0, 7.1, 4.0, 2.15][branch.depth] ?? 2.15
    const stroke = `M${branch.x0} ${branch.y0} Q${branch.cx} ${branch.cy} ${branch.x} ${branch.y}`
    const heat = view.cutHeat?.get(branch.id)
    if (heat) {
      ctx.save()
      ctx.globalAlpha *= 0.42 + heat * 0.48
      paintPath(ctx, stroke, '#dca544', width + 3 + heat * 5)
      ctx.restore()
    }
    paintPath(ctx, stroke, '#494936', width)
    ctx.save()
    ctx.translate(0, -width * 0.17)
    paintPath(ctx, stroke, '#b49c6b96', width * 0.26)
    ctx.restore()
    if (branch.bend && view.wireId !== branch.id) paintCoil(ctx, branch, false)
  }
  for (const branch of styled
    .filter(item => item.tip)
    .sort((a, b) => a.y - b.y)) {
    const size = branch.leaf * clamp((branch.length + 12) / 30, 0.52, 1.04)
    const stamp = leafStamp(branch.id)
    ctx.globalAlpha = branch.alpha * (view.ghost?.has(branch.id) ? 0.22 : 0.99)
    ctx.drawImage(
      stamp,
      branch.x - 30 * size,
      branch.y - 24 * size,
      62 * size,
      40 * size,
    )
    if (view.flowers) paintFlowers(ctx, branch, size)
  }
  ctx.globalAlpha = 1
  const selectedTip = styled.find(branch => branch.id === view.wireId)
  if (selectedTip) paintCoil(ctx, selectedTip, true)
  if (view.tips) {
    for (const branch of styled) {
      if (!view.tips.has(branch.id)) continue
      const selected = view.wireId === branch.id
      ellipse(
        ctx,
        branch.x,
        branch.y,
        selected ? 5.5 : 3.7,
        selected ? 5.5 : 3.7,
        '#fff0d4',
      )
      ellipse(
        ctx,
        branch.x,
        branch.y,
        selected ? 3.4 : 2.15,
        selected ? 3.4 : 2.15,
        '#a65336',
      )
    }
  }
  const anchor = styled.find(branch => branch.id === view.mark?.id)
  if (anchor && view.mark) {
    const [x, y] = branchPoint(anchor, view.mark.t)
    paintScissors(ctx, x, y, 9)
  }
  if (view.buds) {
    for (const branch of styled) {
      if (!view.buds.has(branch.id) || !branch.tip) continue
      ellipse(ctx, branch.x + 1, branch.y - 4, 2.2, 2, '#ecd18a')
    }
  }
}

function makeLeaves(branches: PlacedBranch[], ids: Set<string>) {
  return branches
    .filter(branch => ids.has(branch.id) && branch.tip)
    .slice(0, 9)
    .flatMap(branch => {
      const rng = random(`${branch.id}/fall`)
      return Array.from({length: 6}, () => ({
        x: branch.x + (rng() - 0.5) * 27,
        y: branch.y + (rng() - 0.7) * 15,
        drift: (rng() - 0.5) * 59,
        fall: 35 + rng() * 77,
        spin: (rng() - 0.5) * 9,
        delay: rng() * 0.22,
        size: 2 + rng() * 5,
        color:
          ['#42634b', '#829260', '#aa804c'][Math.floor(rng() * 3)] ?? '#42634b',
      }))
    })
}

function paintLeaves(
  ctx: CanvasRenderingContext2D,
  leaves: ReturnType<typeof makeLeaves>,
  progress: number,
) {
  for (const leaf of leaves) {
    const t = clamp((progress - leaf.delay) / 0.78, 0, 1)
    if (t === 0 || t === 1) continue
    ctx.save()
    ctx.globalAlpha = Math.min(t * 12, (1 - t) * 2.5, 1)
    ctx.translate(
      leaf.x + leaf.drift * t + Math.sin(t * 11) * 5,
      leaf.y + leaf.fall * t ** 1.6,
    )
    ctx.rotate(leaf.spin * t)
    ctx.scale(1, 0.64 + Math.abs(Math.cos(t * 9)) * 0.36)
    paintPath(
      ctx,
      `M${-leaf.size} 0 Q0 ${-leaf.size} ${leaf.size} 0 Q0 ${leaf.size * 0.65} ${-leaf.size} 0Z`,
      leaf.color,
    )
    ctx.restore()
  }
}

function paintSpotlight(
  ctx: CanvasRenderingContext2D,
  branch: PlacedBranch,
  mark: CutMark,
  wire: boolean,
  inPlace?: boolean,
) {
  const [x, y] = branchPoint(branch, mark.t)
  const side = x < WIDTH / 2 ? 1 : -1
  if (!inPlace) {
    const shade = ctx.createRadialGradient(x, y, 17, x, y, 58)
    shade.addColorStop(0, '#f6f0e300')
    shade.addColorStop(1, '#f6f0e3b5')
    ctx.fillStyle = shade
    ctx.fillRect(-WIDTH / 2, -HEIGHT / 2, WIDTH * 2, HEIGHT * 2)
  }
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(side, 1)
  const arrow = 'M38 30 Q22 28 10 11 M11 20 L10 11 L19 13'
  paintPath(ctx, arrow, '#fff6e2', 3.8)
  paintPath(ctx, arrow, '#8d422f', 1.7)
  ctx.restore()
  if (!wire) paintScissors(ctx, x, y, 9)
}

function paintReplayLabels(
  ctx: CanvasRenderingContext2D,
  labels: {anchor: Point; text: string}[],
  t: number,
) {
  ctx.save()
  ctx.globalAlpha = clamp(Math.min(t * 30, (0.48 - t) * 16), 0, 1)
  ctx.font = '600 11px system-ui, sans-serif'
  const spacing = Math.min(19, 185 / Math.max(1, labels.length))
  let nextY = 46
  for (const [
    i,
    {
      anchor: [x, y],
      text,
    },
  ] of labels.entries()) {
    const labelY = Math.max(
      nextY,
      Math.min(y + 18, 231 - (labels.length - i - 1) * spacing),
    )
    nextY = labelY + spacing
    const w = Math.min(304, ctx.measureText(text).width) + 10
    const left = clamp(x - w / 2, 9, WIDTH - w - 9)
    paintPath(
      ctx,
      `M${x} ${y} L${clamp(x, left + 3, left + w - 3)} ${labelY}`,
      '#947958',
      0.8,
    )
    ctx.fillStyle = '#fbf2dd'
    ctx.beginPath()
    ctx.roundRect(left, labelY, w, 16, 3)
    ctx.fill()
    ctx.fillStyle = '#573e2b'
    ctx.fillText(text, left + 5, labelY + 12, w - 10)
  }
  ctx.restore()
}

export function createPainter(
  canvas: HTMLCanvasElement,
  {miniature = false, animate = true} = {},
) {
  const ctx = canvasContext(canvas)
  if (!miniature) {
    paper ??= makeBackdrop()
    const cursor = scratch(26, 26)
    paintScissors(cursor, 13, 13, 10)
    canvas.style.setProperty(
      '--scissors',
      `url(${cursor.canvas.toDataURL()}) 13 13, crosshair`,
    )
  }
  const backdrop = miniature ? undefined : paper
  pot ??= makePot()
  const vessel = pot

  let view: Partial<Scene> = {}
  let branches: PlacedBranch[] = []
  let transition: Animation | null = null
  let offsetX = 0
  let offsetY = 0
  let scale = 1
  let pixelRatio = 1
  let width = 0
  let height = 0
  let frame = 0
  let lastPaint = -100

  function paint(now: number) {
    if (!view.tree || !width || !height) return
    const still = reducedMotion.matches || miniature || !animate
    const phase = still ? 0 : now * turning
    const animation = still ? null : transition
    const t = animation
      ? clamp((now - animation.start) / animation.duration, 0, 1)
      : 1
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    if (backdrop) {
      ctx.drawImage(backdrop, 0, 0, width, height)
    } else {
      ctx.fillStyle = '#eee6d0'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.translate(offsetX, offsetY)
    ctx.scale(scale, scale)

    const snipping = animation?.kind === 'snip'
    if (snipping && t < 0.37)
      ctx.translate(Math.sin(t * 60) * 2.2 * (1 - t / 0.37), 0)
    guidePath(ctx, view.brief, false)
    paintWeather(
      ctx,
      view.weather,
      reducedMotion.matches || !animate ? 0 : now / 1000,
    )
    ctx.drawImage(vessel, 97, 231, 166, 72)
    if (view.winter || view.weather === 'frost') paintSnow(ctx)
    paintTrunk(ctx)

    if (snipping) {
      const alpha = (id: string) =>
        animation.removed.has(id) ? 0.42 * (1 - Math.min(t * 2, 1)) : 1
      paintBranches(ctx, branches, phase, {
        alpha,
        falling: animation.removed,
        fall: t,
        flowers: view.weather === 'bloom',
      })
      paintLeaves(ctx, animation.leaves, t)
    } else if (animation?.kind === 'replay' && t < 1) {
      if (t < 0.36) {
        const fall = clamp((t - 0.09) / 0.27, 0, 1)
        const alpha = (id: string) =>
          animation.removed.has(id) ? 1 - easeOut(fall) : 1
        paintBranches(ctx, animation.older, phase, {
          alpha,
          falling: animation.removed,
          fall,
        })
      } else {
        const grow = easeOut(clamp((t - 0.36) / 0.64, 0, 1))
        const bud = easeOut(clamp((t - 0.51) / 0.49, 0, 1))
        const next = branches.map(branch => {
          const old = animation.previous.get(branch.id)
          if (!old)
            return {
              ...branch,
              x: branch.x0 + (branch.x - branch.x0) * bud,
              y: branch.y0 + (branch.y - branch.y0) * bud,
              cx: branch.x0 + (branch.cx - branch.x0) * bud,
              cy: branch.y0 + (branch.cy - branch.y0) * bud,
              leaf: branch.leaf * (0.42 + 0.58 * bud),
            }
          const grown = {...branch}
          for (const key of ['x0', 'y0', 'x', 'y', 'cx', 'cy'] as const) {
            grown[key] = old[key] + (branch[key] - old[key]) * grow
          }
          return grown
        })
        const alpha = (id: string) => (animation.previous.has(id) ? 1 : bud)
        paintBranches(ctx, next, phase, {
          alpha,
          buds: bud > 0.6 ? animation.buds : null,
          flowers: view.weather === 'bloom',
        })
      }
      paintLeaves(ctx, animation.leaves, clamp((t - 0.08) / 0.59, 0, 1))
      if (t < 0.48) paintReplayLabels(ctx, animation.labels, t)
    } else {
      paintBranches(ctx, branches, phase, {
        ...view,
        still,
        flowers: view.weather === 'bloom',
      })
    }
    guidePath(ctx, view.brief, true)
    if (view.spotlight) {
      const {mark, tool, inPlace} = view.spotlight
      const branch = branches.find(item => item.id === mark.id)
      if (branch) paintSpotlight(ctx, branch, mark, tool === 'wire', inPlace)
    }
  }

  function tick(now: number) {
    if (now - lastPaint > 29) {
      paint(now)
      lastPaint = now
    }
    frame = requestAnimationFrame(tick)
  }

  function syncMotion() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (
      animate &&
      (!miniature || movingWeather(view.weather)) &&
      !reducedMotion.matches
    )
      frame = requestAnimationFrame(tick)
    paint(performance.now())
  }

  function resize() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    if (!width || !height) return
    pixelRatio = Math.min(2, devicePixelRatio || 1)
    canvas.width = Math.round(width * pixelRatio)
    canvas.height = Math.round(height * pixelRatio)
    scale = Math.min(
      width / (miniature ? 316 : WIDTH),
      height / (miniature ? HEIGHT : 308),
    )
    offsetX = (width - WIDTH * scale) / 2
    offsetY = (height - (HEIGHT - 6) * scale) / 2
    paint(performance.now())
  }

  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(canvas)
  reducedMotion.addEventListener('change', syncMotion)

  return {
    show(next: Scene) {
      if (view.tree !== next.tree) branches = geometry(next.tree)
      const changedMotion =
        movingWeather(view.weather) !== movingWeather(next.weather)
      view = next
      transition = null
      if (next.yesterday && !reducedMotion.matches) {
        const older = geometry(next.yesterday.tree)
        const removed = new Set(next.yesterday.removed)
        transition = {
          kind: 'replay',
          start: performance.now(),
          duration: REPLAY_MS,
          older,
          removed,
          buds: new Set(next.yesterday.buds),
          previous: new Map(older.map(branch => [branch.id, branch])),
          leaves: makeLeaves(older, removed),
          labels: older
            .flatMap(branch => {
              const names = next.yesterday?.cutters[branch.id]
              return names?.length
                ? [
                    {
                      anchor: branchPoint(branch, 0.64),
                      text: names.map(name => `u/${name}`).join(' · '),
                    },
                  ]
                : []
            })
            .sort((a, b) => a.anchor[1] - b.anchor[1]),
        }
      }
      if (!frame || (miniature && changedMotion)) syncMotion()
      else paint(performance.now())
    },
    snip(removed: Set<string>) {
      transition = {
        kind: 'snip',
        start: performance.now(),
        duration: SNIP_MS,
        removed,
        leaves: makeLeaves(branches, removed),
      }
    },
    point(event: PointerEvent): Point {
      const box = canvas.getBoundingClientRect()
      return [
        (event.clientX - box.left - offsetX) / scale,
        (event.clientY - box.top - offsetY) / scale,
      ]
    },
    hitRadius(pixels: number) {
      return pixels / scale
    },
    dispose() {
      if (frame) cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      reducedMotion.removeEventListener('change', syncMotion)
    },
  }
}
