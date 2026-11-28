const fs=require('node:fs'), path=require('node:path')
const root=path.join(process.env.DSH_TEST_APP,'Contents/Resources/app.asar/dsh/node_modules')
const out=path.join(process.env.DSH_HOME,'runtime/node_modules')
const seen=new Set()
function copy(from,to) {
 if (fs.statSync(from).isDirectory()) {
  fs.mkdirSync(to,{recursive:true})
  for(const f of fs.readdirSync(from)) if(f!=='node_modules') copy(path.join(from,f),path.join(to,f))
 } else fs.writeFileSync(to,fs.readFileSync(from))
}
function pkg(name) {
 if (seen.has(name)) return
 seen.add(name)
 const from=path.join(root,name),meta=JSON.parse(fs.readFileSync(path.join(from,'package.json')))
 copy(from,path.join(out,name))
 for(const dep of Object.keys(meta.dependencies||{}))pkg(dep)
}
for(const n of ['dsh-scope','dsh-error','cordis','dsh-tools','dsh-llm','dsh-typert-protocol'])pkg('@deepseek-ai/'+n)
for(const n of process.argv.slice(2))pkg(n)
console.log('官方宿主依赖',seen.size)
