/**
 * 舞台样式不能串台：`.desk-doc` 这类裸单类会匹配到视频 / 声音 / 雷达里的同名元素，
 * 本插件自己的块必须收在命名空间里。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const bench = await readFile(new URL('../src/stage/styles/bench.css', import.meta.url), 'utf8')

test('bench.css 顶层没有裸 .desk-doc（main / assets 也一样）', () => {
  for (const name of ['desk-doc', 'desk-doc-main', 'desk-assets']) {
    const bare = new RegExp(`(^|\\n)\\.${name}(?![\\w-])`)
    assert.doesNotMatch(bench, bare, `.${name} 不能在顶层裸着，会匹配到别的插件里的同名元素`)
  }
})

test('移除的成稿编辑区和素材区没有留下存量样式', () => {
  for (const name of ['desk-doc', 'desk-doc-main', 'desk-assets']) {
    const scoped = new RegExp(`\\.stage-scope\\[data-wb='desk'\\]\\s+(?::where\\([^)]*\\)\\s+)?\\.${name}(?![\\w-])`)
    assert.doesNotMatch(bench, scoped)
  }
})
