/**
 * 測試執行器：esbuild 打包 → node 內建 test runner。
 *
 * 為什麼需要打包這一層：src 裡的 import 沒有副檔名（`from './placeFields'`），
 * 那是 bundler 的慣例、不是合法的 ESM 規格，所以 node 不能直接解析這些模組。
 * esbuild 先把每支測試連同它 import 的 src 模組打包成單一檔案，再交給 node --test。
 *
 * 為什麼不用測試框架：這個專案要測的全是純函式，框架唯一多給的就是「模組解析」
 * 與「報表」——報表 node:test 本來就有，模組解析用 esbuild（vite 的既有相依）
 * 就解決了。換成 vitest 的代價是新的相依樹與多出來的 npm audit 項目，
 * 對一個主打「沒有後端、相依極少」的專案划不來。
 *
 * 用法：
 *   npm test              跑全部
 *   npm test polyline     只跑檔名含 polyline 的
 */
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdir, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testsDir = path.join(root, 'tests')
// 放在 node_modules 底下：本來就被 .gitignore 排除，也明確是可丟棄的快取
const outDir = path.join(root, 'node_modules/.cache/tests')

const filter = process.argv[2]

const all = (await readdir(testsDir)).filter((name) => name.endsWith('.test.mjs'))
const entries = filter ? all.filter((name) => name.includes(filter)) : all

if (entries.length === 0) {
  console.error(filter ? `找不到符合 "${filter}" 的測試檔` : 'tests/ 下沒有 *.test.mjs')
  process.exit(1)
}

await rm(outDir, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })

await build({
  entryPoints: entries.map((name) => path.join(testsDir, name)),
  outdir: outDir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  // 保留 .mjs，不依賴 package.json 的 type 欄位
  outExtension: { '.js': '.mjs' },
  logLevel: 'error',
})

console.log(`打包 ${entries.length} 支測試 → node --test\n`)

const child = spawn(process.execPath, ['--test', outDir], { stdio: 'inherit' })
child.on('exit', (code) => process.exit(code ?? 1))
