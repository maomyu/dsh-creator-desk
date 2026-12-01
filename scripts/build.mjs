import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build, transform } from 'esbuild'
import { buildIsland } from './island.mjs'

// The inbox has its own React root. Only its content digest goes in the startup bundle.
const {code: islandText} = await buildIsland()
const islandDigest = createHash('sha256').update(islandText).digest('hex')
await mkdir('dist', { recursive: true })

const externalizedCss = new Set()
async function buildStylesheet(name, files) {
  for (const file of files) externalizedCss.add(path.resolve(file))
  const parts = await Promise.all(files.map(async file => {
    const { code } = await transform(await readFile(file, 'utf8'), { loader: 'css', minify: true, charset: 'utf8', legalComments: 'none' })
    return code
  }))
  const css = parts.join('')
  await writeFile('dist/' + name + '.css', css)
  return JSON.stringify('api/media-desk/' + name + '.css?v=' + createHash('sha256').update(css).digest('hex'))
}
// Shared shell & stage CSS files are already bundled into dist/desk.css (always loaded at mount).
// Keep their studio-local copies in externalizedCss so esbuild strips their text imports without
// emitting 3x-4x duplicate rules and duplicate :has() selectors into dist/voice|video|image.css.
for (const sharedCopy of [
  'src/studios/image/src/stage/styles/generated.css',
  'src/studios/video/src/shell/theme.css',
  'src/studios/video/src/shell/ask.css',
  'src/studios/video/src/shell/prototype.css',
  'src/studios/video/src/stage/styles/generated.css',
  'src/studios/voice/src/shell/theme.css',
  'src/studios/voice/src/shell/ask.css',
  'src/studios/voice/src/shell/prototype.css',
  'src/studios/voice/src/stage/styles/generated.css',
]) externalizedCss.add(path.resolve(sharedCopy))

const imageStyles = await buildStylesheet('image', ['src/studios/image/src/styles.css', 'src/studios/studio.css'])
const videoStyles = await buildStylesheet('video', [
  'src/studios/video/src/prototype-results.css',
  'src/studios/video/src/video-shot-review.css',
  'src/studios/video/src/boardui.css',
  'src/studios/video/src/video.css',
])
const voiceStyles = await buildStylesheet('voice', [
  'src/studios/voice/src/voice.css',
])
const deskStyles = await buildStylesheet('desk', [
  'src/styles.css', 'src/shell/theme.css', 'src/shell/ask.css', 'src/result.css', 'src/shell/prototype.css',
  'src/prototype-results.css', 'src/stage/styles/generated.css', 'src/shell/desk-board.css',
  'src/tabletop/tabletop.css', 'src/stage/styles/folio.css', 'src/studios/result-views.css',
  'src/boardui/boardui.css',
])

/**
 * 样式是以文本打进包的（挂载时整段塞进 <style>）。走 text loader 时 esbuild 不会压缩它，
 * 注释、缩进、换行原样进了产物，占掉客户端包 gzip 的一半。这里在构建期先用同一个 esbuild
 * 的 CSS 压缩器过一遍：只动空白和注释，规则、顺序、选择器、声明一个不删，注入的仍是同一份样式。
 */
const cssMinify = {
  name: 'css-text-minify',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async (args) => {
      if (externalizedCss.has(path.resolve(args.path))) {
        return { contents: 'export default ""', loader: 'js' }
      }
      const raw = await readFile(args.path, 'utf8')
      const out = await transform(raw, { loader: 'css', minify: true, charset: 'utf8', legalComments: 'none' })
      return { contents: `export default ${JSON.stringify(out.code)}`, loader: 'js' }
    })
  },
}

const result = await build({
  entryPoints: ['src/client.jsx'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  charset: 'utf8',
  external: ['react', 'react-dom'],
  define: {
    __DSH_INBOX_ASSET__: JSON.stringify('api/media-desk/inbox.js?v=' + islandDigest),
    __DSH_IMAGE_STYLE__: imageStyles,
    __DSH_DESK_STYLE__: deskStyles,
    __DSH_VIDEO_STYLE__: videoStyles,
    __DSH_VOICE_STYLE__: voiceStyles,
  },
  loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  plugins: [cssMinify],
  legalComments: 'inline',
  // 舞台画布是 .tsx 写的：宿主只给 react，没有 react/jsx-runtime，转回 createElement。
  jsx: 'automatic',
  jsxImportSource: 'react',
  alias: { 'react/jsx-runtime': './src/stage/jsx-runtime.js' },
})
await writeFile('dist/inbox.js', islandText)
await writeFile(
  'dist/client.js',
  "window.__ModuleLoader__.load({id:'dsh-creator-desk',factory(require){const module={exports:{}};let exports=module.exports;\n" +
    result.outputFiles[0].text +
    '\nreturn module.exports;}});\n',
)
console.log('Built standalone client module')
