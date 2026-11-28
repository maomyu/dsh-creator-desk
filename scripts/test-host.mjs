import {mkdtempSync, mkdirSync, readFileSync, readdirSync} from 'node:fs'
import {tmpdir,userInfo} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'

const script=fileURLToPath(import.meta.url)
const directory=fileURLToPath(new URL('./',import.meta.url))
function run(command,args,env=process.env) {
  const child=spawnSync(command,args,{env,stdio:'inherit'})
  if (child.error) throw child.error
  if (child.status!==0) process.exit(child.status || 1)
}
if (!process.argv.includes('--run')) {
  if (process.platform!=='darwin') throw Error('此宿主探针需要 macOS 的 DSH 安装包和 sandbox-exec。')
  const bench=mkdtempSync(join(tmpdir(),'dsh-host-test-'))
  for(const part of ['home','tmp','cache']) mkdirSync(join(bench,part))
  const env={...process.env,HOME:join(bench,'home'),DSH_HOME:bench,DSH_AGENTS_HOME:join(bench,'home','.agents'),CFFIXED_USER_HOME:join(bench,'home'),TMPDIR:join(bench,'tmp'),XDG_CACHE_HOME:join(bench,'cache'),OPENSSL_CONF:'/dev/null'}
  delete env.DEEPSEEK_BASE_URL
  const args=[process.execPath,script,'--run']
  if (process.env.DSH_TEST_IN_SANDBOX==='1') run(args[0],args.slice(1),env)
  else run('/usr/bin/sandbox-exec',['-D','BENCH='+bench,'-D','REPO='+resolve('..'),'-f',join(directory,'test-host.sb'),...args],env)
} else {
  const user=userInfo().homedir
  for(const file of ['.dsh','Library','.cache','.agents','Hypit'].map(item=>join(user,item)).concat('/opt/homebrew/lib/node_modules/@hypit/hypit')) {
    try { readdirSync(file); throw Error('隔离失败：'+file) } catch (e) { if(e.code!=='EPERM') throw e; console.log('EPERM',file) }
  }
  const app=process.env.DSH_APP || '/Applications/DeepSeek Harness.app'
  run(join(app,'Contents/MacOS/DeepSeek Harness'),[join(directory,'test-host-copy.cjs'), ...['dsh-session','dsh-compaction','dsh-compaction-basic','dsh-compaction-tool-result-pruner','dsh-token-meter'].map(name=>'@deepseek-ai/'+name)],{...process.env,ELECTRON_RUN_AS_NODE:'1',DSH_TEST_APP:app})
  const preload=join(directory,'test-host-runtime.mjs')
  const patterns=JSON.parse(readFileSync('package.json','utf8')).scripts.test.split(' ').slice(2)
  run(process.execPath,['--import',preload,'--test',...patterns,'test/host/*.test.js'])
}

