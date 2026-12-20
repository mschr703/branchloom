'use strict';
const { app, BrowserWindow } = require('electron');
const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { openOfflineReader } = require('../dist-main/main/agent-preview-offline.js');
const { readOfflineSource } = require('../dist-main/main/agent-preview-fetch.js');
const { OfflineControl } = require('../dist-main/main/agent-preview-control.js');
const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'branchloom-preview-test-'));
for (const name of ['appData','userData','sessionData','temp','crashDumps','logs']) {
  const local = path.join(work,name);
  fs.mkdirSync(local,{recursive:true});
  app.setPath(name,local);
}
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-breakpad');
app.commandLine.appendSwitch('no-first-run');
app.on('window-all-closed',()=>{});
const timeout = setTimeout(()=>{ console.error('TIMEOUT'); app.exit(1); },30_000);
let shown = false;
app.on('browser-window-created',(_,win)=>win.on('show',()=>{shown=true;win.hide();}));
async function main(){
  const requests = [];
  let port;
  const server = http.createServer((req,res)=>{
    requests.push({url:req.url,method:req.method,token:!!req.headers.authorization,cookie:!!req.headers.cookie});
    if(req.url!=='/'){res.writeHead(403);res.end('forbidden');return}
    const trap = 'http://127.0.0.1:'+port+'/unexpected';
    const page = '<!doctype html><meta http-equiv="refresh" content="1;url='+trap+'">' +
      '<style>p{background:url('+trap+')}</style><img src="'+trap+'"><a href="'+trap+'">Card</a>' +
      '<script>fetch("'+trap+'")</script><button>Delete</button>'+
      '<details><summary onclick="fetch(\''+trap+'\')">Öffne</summary><p>Only on this local card</p></details>'+
      '<p>Part</p>'.repeat(36);
    res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(page);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  port=server.address().port;
  const source={projectId:'project',cardId:'card',id:'preview',url:'http://127.0.0.1:'+port+'/',port,state:'ready',worktreePath:'fixture',managed:true};
  let active=true;
  const current=()=>active;
  const run={projectId:'project',cardId:'card',sessionId:'session',agentId:'standard',revision:4,previewId:'preview'};
  let reader,control;
  let closed=0;
  try {
    const payload = await readOfflineSource(source,async()=>source,current,new AbortController().signal);
    reader = await openOfflineReader(payload,current,()=>{closed++},async contents=>{
      const image = await contents.capturePage();
      assert.equal(image.isEmpty(),false);
      return image.toPNG();
    });
    const receipts=[];
    control = new OfflineControl(run,reader,current,()=>{},r=>receipts.push(r));
    const review = await control.prepare();
    assert.deepEqual(review.page.sections,[{index:0,label:'Öffne',open:false,visible:true}]);
    const preview = await reader.image();
    assert.ok(preview.length>100);
    const approved = control.allow(review.revision);
    control.propose('session',approved.revision,{kind:'toggle',index:0});
    const proposed = control.inspect();
    const acted = await control.decide(proposed.revision,proposed.proposal.id,true);
    assert.equal(acted.page.sections[0].open,true);
    assert.equal(acted.page.sections[0].visible,true);
    const human = control.take(acted.revision);
    assert.throws(()=>control.propose('session',human.revision,{kind:'toggle',index:0}));
    const moved = await control.navigate(human.revision,{kind:'down'});
    assert.ok(moved.page.y>0);
    assert.equal(moved.page.sections[0].visible,false);
    assert.equal(moved.demo,undefined);
    await assert.rejects(control.navigate(moved.revision,{kind:'toggle',index:0}));
    const marked=await control.demonstrate(moved.revision,'demo-start');
    assert.deepEqual(marked.demo,{state:'recording',startY:moved.page.y,steps:[]});
    const returned=await control.navigate(marked.revision,{kind:'up'});
    const edited=await control.navigate(returned.revision,{kind:'toggle',index:0});
    assert.equal(edited.page.sections[0].open,false);
    assert.deepEqual(edited.demo.steps,[{kind:'up',y:returned.page.y},{kind:'toggle',index:0,open:false,y:edited.page.y}]);
    assert.throws(()=>control.submit(edited.revision,'Not yet'));
    const matched=await control.demonstrate(edited.revision,'demo-replay');
    assert.equal(matched.demo.state,'matched');
    assert.deepEqual(matched.page,edited.page);
    assert.deepEqual(await reader.observe(),edited.page);
    assert.deepEqual(control.poll('session'),{state:'user'});
    assert.equal(receipts.length,0);
    await assert.rejects(control.demonstrate(matched.revision,'demo-replay'));
    const handed = control.submit(matched.revision,'Continue here');
    assert.equal(handed.demo,undefined);
    assert.equal(handed.owner,'pending');
    assert.throws(()=>control.fetch('other'));
    const turn = control.fetch('session');
    assert.deepEqual(Object.keys(turn).sort(),['handoffId','nonce','note','page']);
    assert.equal(turn.note,'Continue here');
    assert.equal(turn.page.sections[0].open,false);
    assert.throws(()=>control.acknowledge('other',turn.nonce));
    control.acknowledge('session',turn.nonce);
    assert.equal(control.poll('session').state,'agent');
    assert.equal(JSON.stringify(turn).includes('Only on this local card'),false);
    assert.deepEqual(receipts.map(r=>r.state),['pending','fetched','acknowledged']);
    await new Promise(resolve=>setTimeout(resolve,1300));
    assert.deepEqual(requests,[{url:'/',method:'GET',token:false,cookie:false}]);
    assert.equal(shown,false);
    assert.ok(BrowserWindow.getAllWindows().every(window=>!window.isVisible()));
    active=false;
    assert.throws(()=>control.inspect());
    assert.equal(closed,1);
    console.log(JSON.stringify({ok:true,electron:process.versions.electron,requests:requests.length,
      receipts:receipts.map(r=>r.state),closed,visible:shown,readOnlyCopy:true,replayedSteps:matched.demo.steps.length}));
  }finally{
    control?.close();
    reader?.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
app.whenReady().then(main).then(() => { clearTimeout(timeout); app.exit(0); }, reason => { console.error(reason); app.exit(1); });
