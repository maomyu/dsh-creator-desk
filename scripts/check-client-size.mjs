import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const base = process.argv[2]
if (!base || !/^[a-f0-9]{7,40}$/i.test(base)) throw Error('请提供已验收的基线提交哈希。')
for (const file of ['dist/client.js','dist/inbox.js']) {
  const before = execFileSync('git',['show',base+':'+file],{maxBuffer:8*1024*1024})
  const after = readFileSync(file)
  const size = buf => gzipSync(buf,{level:9}).length
  console.log(file,'raw',before.length,'→',after.length,'gzip -9',size(before),'→',size(after))
  if (after.length>before.length || size(after)>size(before)) process.exitCode=1
  if (file === 'dist/client.js' && size(after) > 200_000) {
    console.error('工作台入口 JS gzip 超过 200,000 字节')
    process.exitCode = 1
  }
}
