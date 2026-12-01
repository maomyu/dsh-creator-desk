import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const skill = fileURLToPath(new URL('../own-skills/dshdesk-video-build/', import.meta.url))
const animSkill = fileURLToPath(new URL('../own-skills/dshdesk-video-animation/', import.meta.url))
const archive = join(skill, 'references/dashi-animationstyle.tar.gz')
const script = join(skill, 'scripts/review-cut.mjs')
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dashi-edit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('bundled Dashi creates all seven styles offline with the original render and licensed examples', t => {
  const dir = temp(t)
  const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).split('\n')
  assert.ok(!entries.some(file => /\.(wav|mp4|mp3)$/iu.test(file)))
  execFileSync('tar', ['-xzf', archive, '-C', dir])
  const create = join(dir, 'pipeline/新建作品.mjs')
  const list = execFileSync(process.execPath, [create, '--list'], { encoding: 'utf8' })
  const work = temp(t)
  for (const style of ['扁平流程图','手绘笔记','立体卡通','黑底科技','复古报刊','超现实拼贴','复古剪纸']) {
    assert.ok(list.includes(style))
    assert.ok(entries.includes('styles/' + style + '/模板.html'))
    execFileSync(process.execPath,[create,join(work,style),'--style',style])
    assert.deepEqual(readFileSync(join(work,style,'index.html')),readFileSync(join(dir,'styles',style,'模板.html')))
  }
  const voice = join(work,'guide.wav')
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','anullsrc','-t','0.1',voice])
  const guide = readFileSync(join(animSkill,'SKILL.md'),'utf8')
  const createBlock = guide.split(/```sh\r?\n/u).slice(1).map(block=>block.split(/\r?\n\s*```/u)[0].trim())
    .find(block=>block.startsWith('node "$SKILL/pipeline/新建作品.mjs" "$WORK/动画"'))
  assert.ok(createBlock)
  execFileSync('/bin/sh',['-ec',createBlock],{env:{...process.env,WORK:work,VOICE:voice,STYLE:'黑底科技',SKILL:animSkill}})
  assert.deepEqual(readFileSync(join(work,'动画/Dashi-animationstyle-LICENSE.txt')),readFileSync(join(animSkill,'LICENSE')))
  assert.ok(readFileSync(join(dir, 'LICENSE'), 'utf8').includes('Dashi AI Lab'))
  assert.ok(entries.includes('pipeline/render.mjs'))
  assert.ok(entries.includes('pipeline/丰富度检查.mjs'))
})

test('final MP4 review includes cue-end and silent footage, escapes labels, and keeps previous evidence', t => {
  const dir = temp(t)
  const movie = join(dir, 'clip.mp4'), edit = join(dir, 'edit.json'), output = join(dir, 'report')
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=80x100:rate=10:duration=2','-c:v','mpeg4',movie])
  const data = {fps:10,frames:20,cues:[{id:1,text:'点这里',start:0,end:1.4}],marks:{'<点击>':{start:0,end:.2}},shots:[{id:'s1',from:0,until:15,anchors:['<点击>']},{id:'music',from:15,until:20}]}
  const run = () => spawnSync(process.execPath,[script,movie,edit,output],{encoding:'utf8'})
  writeFileSync(edit, JSON.stringify({...data,frames:40}))
  assert.notEqual(run().status, 0)
  assert.ok(!readdirSync(dir).includes('report'))
  writeFileSync(edit, JSON.stringify(data))
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(readFileSync(join(output,'review.json'),'utf8'))
  assert.deepEqual(report.rows[0].frames.map(f=>f.frame),[0,3,13])
  assert.equal(report.rows[1].shot,'music')
  assert.ok(readdirSync(output).includes(report.rows[0].frames[2].file))
  assert.ok(readFileSync(join(output,'index.html'),'utf8').includes('&lt;点击&gt;'))
  assert.match(run().stderr,/已存在|EEXIST/u)
})

test('compiled cross-cue words, unbound shots, later speech and mixed-rate video retain actual presented frames', t => {
  const dir = temp(t)
  const movie = join(dir,'source.mp4'), edit = join(dir,'edit.json'), output = join(dir,'review')
  const sub = join(dir,'subs.json'), board = join(dir,'board.json')
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',"nullsrc=size=80x100:rate=25:duration=2,geq=lum='if(eq(mod(N,2),0),40,200)':cb=128:cr=128",'-c:v','mpeg4',movie])
  const cues = [{id:1,text:'点',start:0,end:.3,hide:.3},{id:2,text:'开',start:.5,end:.9,show:.5,hide:.9},{id:3,text:'完成',start:1.5,end:2,show:1.5,hide:2}]
  writeFileSync(sub,JSON.stringify({cues,chars:[{cue:1,text:'点',start:0,end:.1+.2},{cue:2,text:'开',start:.5,end:.9}]}))
  writeFileSync(board,JSON.stringify({fps:10,frames:20,shots:[{id:'s',from:0,until:20,sourceIn:0,sourceOut:2}],marks:[{name:'单字',phrase:'点',cue:1},{name:'跨句',phrase:'点开'}]}))
  execFileSync(process.execPath,[join(skill,'scripts/screen-edit.mjs'),sub,board,edit])
  execFileSync(process.execPath,[script,movie,edit,output])
  const {rows} = JSON.parse(readFileSync(join(output,'review.json'),'utf8'))
  const framesFor = name => rows.find(row => row.name === name).frames.map(f => f.frame)
  assert.deepEqual(framesFor('单字'),[0,3,2])
  assert.deepEqual(framesFor('跨句'),[0,3,8])
  assert.deepEqual(framesFor('镜头抽查'),[0,9,19])
  assert.ok(rows.some(row => row.name === '字幕抽查' && row.cue === '完成' && row.frames.at(-1).frame === 19))
  assert.ok(rows.some(row => row.name === '字幕留白' && row.frames[1].frame === 11))
  const first = rows.find(row => row.name === '单字').frames[0]
  const luminance = execFileSync('ffmpeg',['-v','error','-i',join(output,first.file),'-vf','scale=1:1,format=gray','-frames:v','1','-f','rawvideo','-'])
  assert.ok(luminance[0] < 80, 'at t=0 the source displays the dark frame, before the following bright frame')
  writeFileSync(sub,JSON.stringify({cues,chars:[{cue:1,text:'点',start:.3,end:.3},{cue:2,text:'开',start:.5,end:.5}]}))
  const zero = join(dir,'zero.json')
  execFileSync(process.execPath,[join(skill,'scripts/screen-edit.mjs'),sub,board,zero])
  const retry = join(dir,'zero-review')
  execFileSync(process.execPath,[script,movie,zero,retry])
  assert.equal(JSON.parse(readFileSync(join(retry,'review.json'))).rows.find(r=>r.name==='跨句').frames.at(-1).frame,8)
})

test('upstream scanner checks a rotated portrait delivery in a fresh animation project', t => {
  const dir = temp(t)
  execFileSync('tar',['-xzf',archive,'-C',dir,'pipeline/丰富度检查.mjs'])
  const src = join(dir,'landscape.mp4'), portrait = join(dir,'portrait.mp4')
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=192x108:rate=10:duration=3','-c:v','mpeg4',src])
  execFileSync('ffmpeg',['-v','error','-display_rotation','90','-i',src,'-c','copy',portrait])
  const report = join(dir,'review','scan')
  execFileSync(process.execPath,[join(skill,'scripts/dashi-scan.mjs'),join(dir,'pipeline'),portrait,report])
  assert.ok(readFileSync(join(report,'起点-0秒','丰富度.txt'),'utf8').includes('30 帧'))
})
