import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
const base=pathToFileURL(process.env.DSH_HOME+'/runtime/loader.mjs').href
registerHooks({resolve(spec,ctx,next){
 try{return next(spec,ctx)}catch(e){
  if(e.code!=='ERR_MODULE_NOT_FOUND'||!spec.startsWith('@deepseek-ai/'))throw e
  return next(spec,{...ctx,parentURL:base})
 }
}})
