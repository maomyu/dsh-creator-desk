/**
 * 构建 HeroUI 隔离岛（island/）：Tailwind v4 编译样式，esbuild 把 React 19 + HeroUI + 页面打成一个 IIFE，
 * 样式以字符串打进去，挂载时放进 Shadow DOM。产物：island/dist/island.js。
 *
 * 岛有自己的 node_modules（island/package.json：React 19、HeroUI v3、Tailwind v4），
 * 和插件主体用的宿主 React 18 分开。主体构建（scripts/build.mjs）把这个产物当文本打进 client.js，用到时再执行。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ISLAND = join(ROOT, 'island')
const SRC = join(ISLAND, 'src')
const fromIsland = createRequire(join(ISLAND, 'package.json'))
const load = async (name) => import(pathToFileURL(fromIsland.resolve(name)).href)

export async function islandCss({ minify = true } = {}) {
  const { compile, optimize } = await load('@tailwindcss/node')
  const { Scanner } = await load('@tailwindcss/oxide')
  const input = await readFile(join(SRC, 'theme.css'), 'utf8')
  const compiler = await compile(input, { base: SRC, onDependency: () => {} })
  const sources = [{ base: SRC, pattern: '**/*', negated: false }, ...(compiler.sources || [])]
  const scanner = new Scanner({ sources })
  const css = compiler.build(scanner.scan())
  return minify ? optimize(css, { minify: true }).code : css
}

export async function buildIsland({ minify = true } = {}) {
  const { build } = await import('esbuild')
  const css = await islandCss({ minify })
  const result = await build({
    entryPoints: [join(SRC, 'mount.tsx')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify,
    charset: 'utf8',
    legalComments: 'none',
    jsx: 'automatic',
    jsxImportSource: 'react',
    nodePaths: [join(ISLAND, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'island-css',
      setup(b) {
        b.onResolve({ filter: /theme\.css$/ }, (args) => ({ path: args.path, namespace: 'island-css' }))
        b.onLoad({ filter: /.*/, namespace: 'island-css' }, () => ({ contents: css, loader: 'text' }))
      },
    }],
  })
  const code = result.outputFiles[0].text
  await mkdir(join(ISLAND, 'dist'), { recursive: true })
  await writeFile(join(ISLAND, 'dist', 'island.js'), code)
  return { code, css }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { code, css } = await buildIsland()
  console.log(`island: js ${(code.length / 1024).toFixed(0)} KB（含样式 ${(css.length / 1024).toFixed(0)} KB）`)
}
