import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeEvents} from '../src/panel.js';
test('native PTC picture progress targets the draft pages and keeps errors visible',()=>{
 const events=[{type:'tool/ptc-dispatch-start',data:{subCallId:'p:1',name:'desk_pictures',arguments:{platform:'xiaohongshu',role:'page'}}},{type:'tool/ptc-dispatch',data:{subCallId:'p:1',name:'desk_pictures',arguments:{platform:'xiaohongshu',role:'page'},content:[{type:'text',text:'{"error":{"message":"生成失败"}}'}]}}];
 let r=summarizeEvents(events);assert.equal(r.messages.length,1);assert.equal(r.messages[0].label,'生成稿件配图');assert.equal(r.messages[0].target.part,'pages');assert.equal(r.messages[0].state,'error');assert.equal(r.messages[0].error,'生成失败');
});
