import { cpSync, existsSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_SOURCE = path.resolve(HERE, '..', 'frontend', 'dist')
export const DEFAULT_TARGET = path.resolve(HERE, 'web')

export function copyWeb(sourceDir = DEFAULT_SOURCE, targetDir = DEFAULT_TARGET) {
  const src = path.resolve(sourceDir)
  const dst = path.resolve(targetDir)
  const srcIndex = path.join(src, 'index.html')

  if (!existsSync(srcIndex) || !statSync(srcIndex).isFile()) {
    throw new Error(`Missing built frontend entry at ${srcIndex}. Run "npm run build" in frontend/ first.`)
  }

  rmSync(dst, { recursive: true, force: true })
  cpSync(src, dst, { recursive: true })

  const dstIndex = path.join(dst, 'index.html')
  if (!existsSync(dstIndex) || !statSync(dstIndex).isFile()) {
    throw new Error(`Copy completed without ${dstIndex}.`)
  }

  return { source: src, target: dst, index: dstIndex }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  const result = copyWeb()
  console.log(`Copied ${result.source} -> ${result.target}`)
}
