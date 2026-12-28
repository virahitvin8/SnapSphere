import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'

const base = new URL(import.meta.env.BASE_URL, document.baseURI)
env.wasm.wasmPaths = new URL('ort/', base).href
env.wasm.numThreads = 1

function model(filename: string) {
  let pending: Promise<InferenceSession> | undefined
  return () => pending ??= InferenceSession.create(new URL('models/' + filename, base).href, {
    executionProviders: ['wasm'],
    logSeverityLevel: 3,
  }).catch(error => {
    pending = undefined
    throw error
  })
}

const detector = model('face_detection_yunet_2023mar.onnx')
const recognizer = model('face_recognition_sface_2021dec.onnx')
const size = 640
const crop = 112

function surface(side: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!ctx) throw new Error('Face processing requires a 2D canvas')
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

// Both graphs take raw 0–255 planar floats. SFace includes its own normalization.
function pixels(ctx: CanvasRenderingContext2D, order: 'RGB' | 'BGR') {
  const side = ctx.canvas.width
  const rgba = ctx.getImageData(0, 0, side, side).data
  const plane = side * side
  const data = new Float32Array(3 * plane)
  const first = order === 'RGB' ? 0 : 2
  for (let i = 0; i < plane; i++) {
    data[i] = rgba[i * 4 + first]
    data[i + plane] = rgba[i * 4 + 1]
    data[i + 2 * plane] = rgba[i * 4 + 2 - first]
  }
  return new Tensor('float32', data, [1, 3, side, side])
}

type Face = { x: number, y: number, w: number, h: number, score: number, points: number[] }

function duplicate(a: Face, b: Face) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 && w * h > 0.3 * (a.w * a.h + b.w * b.h - w * h)
}

async function detect(image: ImageBitmap) {
  const session = await detector()
  const scale = size / Math.max(image.width, image.height)
  const ctx = surface(size)
  ctx.drawImage(image, 0, 0, image.width * scale, image.height * scale)
  const output = await session.run({ input: pixels(ctx, 'BGR') })
  const candidates: Face[] = []
  for (const stride of [8, 16, 32]) {
    const cls = output['cls_' + stride].data as Float32Array
    const obj = output['obj_' + stride].data as Float32Array
    const box = output['bbox_' + stride].data as Float32Array
    const kps = output['kps_' + stride].data as Float32Array
    const columns = size / stride
    const step = stride / scale
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(cls[i] * obj[i])
      if (!(score >= 0.6)) continue
      const col = i % columns
      const row = Math.floor(i / columns)
      const cx = (col + box[i * 4]) * step
      const cy = (row + box[i * 4 + 1]) * step
      if (cx >= image.width || cy >= image.height) continue
      const w = Math.exp(box[i * 4 + 2]) * step
      const h = Math.exp(box[i * 4 + 3]) * step
      const points = Array.from({ length: 10 }, (_, j) =>
        ((j % 2 ? row : col) + kps[i * 10 + j]) * step)
      candidates.push({ x: cx - w / 2, y: cy - h / 2, w, h, score, points })
    }
  }
  const kept: Face[] = []
  for (const face of candidates.sort((a, b) => b.score - a.score)) {
    if (!kept.some(other => duplicate(face, other))) kept.push(face)
  }
  return kept
}

// OpenCV SFace reference landmarks, in YuNet order.
const target = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366],
  [41.5493, 92.3655], [70.7299, 92.2041]]

function align(ctx: CanvasRenderingContext2D, image: ImageBitmap, p: number[]) {
  // Fit a similarity transform by least squares around the two centroids.
  let x = 0, y = 0, u = 0, v = 0
  for (const [i, point] of target.entries()) {
    x += p[2 * i] / 5
    y += p[2 * i + 1] / 5
    u += point[0] / 5
    v += point[1] / 5
  }
  let dot = 0, cross = 0, norm = 0
  for (const [i, point] of target.entries()) {
    const dx = p[2 * i] - x, dy = p[2 * i + 1] - y
    dot += dx * (point[0] - u) + dy * (point[1] - v)
    cross += dx * (point[1] - v) - dy * (point[0] - u)
    norm += dx * dx + dy * dy
  }
  const a = dot / norm, b = cross / norm
  if (!(Math.hypot(a, b) > 0)) throw new Error('Invalid face landmarks')
  ctx.resetTransform()
  ctx.clearRect(0, 0, crop, crop)
  // Canvas coordinates put pixel centers at half-integers.
  ctx.setTransform(a, b, -b, a, u + 0.5, v + 0.5)
  ctx.translate(-x - 0.5, -y - 0.5)
  ctx.drawImage(image, 0, 0)
  return pixels(ctx, 'RGB')
}

export async function faces(file: Blob): Promise<number[][]> {
  const image = await createImageBitmap(file)
  try {
    const found = await detect(image)
    if (!found.length) return []
    const session = await recognizer()
    const ctx = surface(crop)
    const result: number[][] = []
    for (const face of found) {
      const { fc1 } = await session.run({ data: align(ctx, image, face.points) })
      const vector = Array.from(fc1.data as Float32Array)
      const length = Math.hypot(...vector)
      if (vector.length !== 128 || !Number.isFinite(length) || !length) {
        throw new Error('Invalid SFace embedding')
      }
      result.push(vector.map(value => value / length))
    }
    return result
  } finally {
    image.close()
  }
}
