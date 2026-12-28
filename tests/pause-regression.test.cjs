const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const html = fs.readFileSync(process.argv[2] || path.join(__dirname,'..','index.html'),'utf8');
const script = html.match(/<script>\s*"use strict";([\s\S]*?)<\/script>/)[1];
function makeHarness(inEnv=true) {
  let now=1000, nextId=0;
  const frames=new Map(), els=new Map(), animations=[];
  const calls={ready:0,first:0,load:0,save:[],score:[],ad:0,language:0};
  let pause, resume, audio, loadResolve;
  const eventTarget=()=>({
    listeners:{},
    addEventListener(k,h){(this.listeners[k]??=[]).push(h)},
    dispatchEvent(e){for(const h of this.listeners[e.type]||[])h(e)}
  });
  function el(id='') {
    const node={...eventTarget(),id,style:{},dataset:{},children:[],className:'',_html:'',textContent:'',inert:false};
    const classSet=new Set();
    node.classList={add:(...v)=>v.forEach(x=>classSet.add(x)),remove:(...v)=>v.forEach(x=>classSet.delete(x)),contains:v=>classSet.has(v),toggle:(v,on)=>{if(on===undefined)on=!classSet.has(v);on?classSet.add(v):classSet.delete(v);return on}};
    Object.defineProperty(node,'innerHTML',{get(){return this._html},set(v){this._html=v;this.children=[];if(v.includes('class="item"')){const bar=el();bar.children.push(el());this.children.push(el(),bar,el())}}});
    node.appendChild=x=>{node.children.push(x);return x};
    node.getBoundingClientRect=()=>({width:350,height:350,left:0,top:0});
    node.remove=()=>{};
    node.click=()=>node.onclick?.();
    node.animate=()=>{const a={playState:'running',pending:false,effect:{},currentTime:0,pause(){this.playState='paused'},play(){this.playState='running'}};animations.push(a);return a};
    return node;
  }
  const document={...eventTarget(),documentElement:{},hidden:false,
    getElementById(id){if(!els.has(id))els.set(id,el(id));return els.get(id)},
    createElement:()=>el(),
    querySelectorAll(q){if(q==='#dpad button')return [get('dpad')]; if(q==='[data-close]')return [get('close')];return []},
    getAnimations:()=>animations};
  const get=id=>document.getElementById(id);
  get('dpad').dataset.dir='1,0';get('close').dataset.close='ovSet';
  class ACStub{
    state='running';currentTime=0;destination={};
    resume(){this.state='running';return Promise.resolve()}
    suspend(){this.state='suspended';return Promise.resolve()}
    createOscillator(){return{frequency:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){},start(){},stop(){}}}
    createGain(){return{gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}}}
  }
  const sdk={IN_PLAYABLES_ENV:inEnv,
    system:{onPause:f=>pause=f,onResume:f=>resume=f,onAudioEnabledChange:f=>audio=f,getLanguage:()=>{calls.language++;return 'en'},isAudioEnabled:()=>true},
    game:{loadData(){calls.load++;return new Promise(r=>loadResolve=r)},saveData(v){calls.save.push(v);return Promise.resolve()},firstFrameReady(){calls.first++},gameReady(){calls.ready++}},
    engagement:{sendScore:v=>calls.score.push(v)},ads:{requestInterstitialAd(){calls.ad++}}};
  const window={...eventTarget(),AudioContext:ACStub,ytgame:inEnv?sdk:undefined};
  const ctx=vm.createContext({window,document,navigator:{},localStorage:{getItem:()=>null,setItem(){}},performance:{now:()=>now},requestAnimationFrame:f=>{frames.set(++nextId,f);return nextId},cancelAnimationFrame:id=>frames.delete(id),setTimeout:()=>1,clearTimeout(){},console});
  vm.runInContext(script,ctx);
  const run = code=>vm.runInContext(code,ctx);
  function step(ms=100){for(let i=0;i<ms;i+=20){now+=20;const list=[...frames.values()];frames.clear();for(const a of animations)if(a.playState==='running')a.currentTime+=20;list.forEach(f=>f(now))}}
  const event=(type,props={})=>({type,preventDefault(){},...props});
  const key=k=>document.dispatchEvent(event('keydown',{key:k,repeat:false}));
  const pointer=(id,type)=>get(id).dispatchEvent(event(type,{clientX:250,clientY:250}));
  const tick=()=>new Promise(r=>setImmediate(r));
  return {run,step,key,pointer,click:id=>get(id).click(),pause:()=>pause(),resume:()=>resume(),audio:v=>audio(v),load:v=>loadResolve(v),tick,calls,document,window,get,frames,animations};
}
(async()=>{
 if(process.argv.includes('--original')){
  const h=makeHarness();h.step();h.click('startBtn');h.pause();assert.equal(h.run('phase'),'paused');h.click('resumeBtn');assert.equal(h.run('phase'),'playing');console.log('Reproduced original host-pause bypass');return;
 }
 const h=makeHarness();h.step();
 const snapshot=()=>JSON.stringify([h.run('({phase,time,score,px,py,path,tiles,visualTs,rafId,lang,muted,bestScore,ytMuted})'),h.calls,h.get('pengBody').style,h.get('bannerTxt').classList.contains('show'),h.animations.map(a=>[a.currentTime,a.playState])]);
 let passed=0;
 function check(value,name){assert.ok(value,name);console.log('PASS '+name);passed++}
 h.pause();let a=snapshot();h.load('{"ice-island-best-score":99}');h.audio(false);await h.tick();h.click('startBtn');h.click('tutBtn');h.key('Enter');h.step(200);
 check(snapshot()===a,'home, asynchronous load and input frozen');
 h.resume();h.step();check(h.run('bestScore===99 && ytMuted===true'),'deferred load and mute applied');
 h.click('startBtn');h.step(150);h.audio(true);
 h.run('floatText(3,3,"+1","#fff",20);banner("test",3000);tone(440,440,.9,"sine",.03);tryMove(1,0)');
 h.pause();check(h.run('phase==="playing"&&rafId===null&&activeTones.size===0')&&h.frames.size===0,'host suspends rendering and active audio without altering round');
 a=snapshot();
 for(const id of ['resumeBtn','restartBtn','quitBtn','againBtn','homeBtn','muteSwitch','setBtn','pauseBtn','close'])h.click(id);
 for(const k of ['Escape','Enter','p',' ','ArrowRight','w'])h.key(k);
 h.pointer('dpad','pointerdown');h.pointer('board','pointerdown');h.pointer('board','pointermove');h.window.dispatchEvent({type:'resize'});h.pause();h.step(1000);
 check(snapshot()===a,'all input paths blocked, board, score, SDK calls and animations unchanged');
 const t=h.run('time');h.resume();h.step(200);
 check(h.run('phase==="playing"')&&h.run('time')>t&&h.run('time')-t<=.21,'same run resumes with no catch-up');
 h.click('pauseBtn');check(h.run('phase==="paused"'),'manual pause remains available');
 h.pause();h.click('resumeBtn');h.step();check(h.run('phase==="paused"'),'manual Resume blocked while host paused');
 h.resume();h.step();check(h.run('phase==="paused"'),'host resume preserves manual pause');
 h.click('resumeBtn');check(h.run('phase==="playing"'),'manual resume works after host resume');
 h.document.hidden=true;h.document.dispatchEvent({type:'visibilitychange'});check(h.run('phase==="playing"')&&!h.document.listeners.visibilitychange,'no Page Visibility in Playables');
 h.run('gameOver(); startGame(); gameOver(); startGame(); gameOver()');h.pause();a=snapshot();h.step(1000);
 check(snapshot()===a&&h.calls.ad===0,'pending interstitial cannot run during host pause');
 h.resume();h.step(1000);check(h.calls.ad===1&&h.run('phase==="over"'),'interstitial only after host resume at result');
 h.click('againBtn');check(h.run('phase==="playing"'),'replay works');
 const web=makeHarness(false);web.step();web.click('tutBtn');check(web.get('ovTut').classList.contains('on'),'standalone tutorial opens');
 web.click('startBtn');web.key('ArrowRight');web.step(200);check(web.run('px===4'),'standalone movement');
 web.document.hidden=true;web.document.dispatchEvent({type:'visibilitychange'});check(web.run('phase==="paused"'),'standalone tab fallback');
 web.click('resumeBtn');check(web.run('phase==="playing"'),'standalone resume');
 console.log(passed+' regression checks passed (VM with stubbed SDK/DOM/animation/audio, not a device/browser test).')
})().catch(e=>{console.error(e);process.exitCode=1});
