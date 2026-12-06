import { zipSync, unzipSync } from 'fflate';
import type { LintReport, StoryProject, StoryNode } from '../types';
import { lintStoryProject } from './linter';
import { reachableFromEntry, getOutgoing } from './graph';
import { blobFromRef } from './storage';
import { ENDING_TAG_META, NODE_TYPE_META } from '../constants';
import { slugify } from './ids';
import scenePlaybackSource from '../../shared/scenePlayback.mjs?raw';
import expressionSource from '../../shared/expression.mjs?raw';
import effectsSource from '../../shared/effects.mjs?raw';
import { getReleaseCoverage } from './releaseCoverage';

interface AssetEntry {
  ref: string;
  path: string;
  bytes: Uint8Array;
  mediaType: string;
}

function cleanBase(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60);
}

async function collectAssets(project: StoryProject, onProgress?: (p: number, label?: string) => void): Promise<{ assets: AssetEntry[]; refMap: Map<string, string> }> {
  const tasks: Array<{ ref: string; base: string }> = [];
  const push = (ref: string | undefined, base: string) => {
    if (!ref) return;
    if (tasks.some((t) => t.ref === ref)) {
      // 同一资源复用首个文件路径
      return;
    }
    tasks.push({ ref, base });
  };
  push(project.posterVerticalUrl, 'poster_9x16');
  push(project.posterCardUrl, 'poster_3x4');
  for (const c of project.characters) push(c.avatarUrl, `char_${cleanBase(c.name)}_${cleanBase(c.id)}`);
  for (const s of project.scenes) {
    push(s.referenceImageUrl, `scene_${cleanBase(s.name)}_${cleanBase(s.id)}`);
    push(s.bgmUrl, `bgm_${cleanBase(s.id)}`);
  }
  for (const node of project.nodes) {
    push(node.keyframeUrl, `kf_${cleanBase(node.id)}`);
    push(node.lastFrameUrl, `lf_${cleanBase(node.id)}`);
    push(node.videoUrl, `vid_${cleanBase(node.id)}`);
    for (const line of node.dialogue) push(line.audioUrl, `tts_${cleanBase(node.id)}_${cleanBase(line.id)}`);
  }

  const assets: AssetEntry[] = [];
  const refMap = new Map<string, string>();
  let done = 0;
  for (const task of tasks) {
    const loaded = await blobFromRef(task.ref);
    if (loaded) {
      const bytes = new Uint8Array(await loaded.blob.arrayBuffer());
      const path = `assets/${task.base}.${loaded.ext}`;
      assets.push({ ref: task.ref, path, bytes, mediaType: loaded.blob.type });
      refMap.set(task.ref, path);
    } else if (task.ref.startsWith('server-media:')) {
      throw new Error(`无法读取服务端素材（${task.base}），请确认后端已启动且文件仍可用`);
    }
    done++;
    onProgress?.(Math.round((done / Math.max(1, tasks.length)) * 55), '正在收集媒体');
  }
  return { assets, refMap };
}

function cloneProject(project: StoryProject): StoryProject {
  return JSON.parse(JSON.stringify(project));
}

function rewriteMedia(clone: StoryProject, refMap: Map<string, string>): StoryProject {
  const mapRef = (ref: string | undefined): string | undefined => (ref ? refMap.get(ref) : undefined);
  clone.posterVerticalUrl = mapRef(clone.posterVerticalUrl);
  clone.posterCardUrl = mapRef(clone.posterCardUrl);
  clone.characters = clone.characters.map((c) => ({
    ...c,
    avatarUrl: mapRef(c.avatarUrl),
    referenceImageUrls: c.referenceImageUrls.map(mapRef).filter(Boolean) as string[],
    takeImageUrls: [],
  }));
  clone.scenes = clone.scenes.map((s) => ({
    ...s,
    referenceImageUrl: mapRef(s.referenceImageUrl),
    bgmUrl: mapRef(s.bgmUrl),
    takeImageUrls: [],
  }));
  clone.nodes = clone.nodes.map((n) => ({
    ...n,
    keyframeUrl: mapRef(n.keyframeUrl),
    lastFrameUrl: mapRef(n.lastFrameUrl),
    videoUrl: mapRef(n.videoUrl),
    idleLoopVideoUrl: mapRef(n.idleLoopVideoUrl),
    keyframeTakeUrls: [],
    takes: [],
    appliedVideoJobIds: undefined,
    dialogue: n.dialogue.map((l) => ({ ...l, audioUrl: mapRef(l.audioUrl), audioTakeUrls: [] })),
  }));
  return clone;
}

function pruneUnreachable(project: StoryProject): StoryProject {
  const clone = cloneProject(project);
  const reachable = reachableFromEntry(clone);
  if (reachable.size) clone.nodes = clone.nodes.filter((n) => reachable.has(n.id));
  return clone;
}

/* ------------------------------------------------------------------ */
/* H5 独立播放器                                                        */
/* ------------------------------------------------------------------ */

export function buildPlayerHtml(projectJson: string, title: string): string {
  const runtime = [scenePlaybackSource, expressionSource, effectsSource].join('\n')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${escapeHtml(title)} · 互动剧</title>
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#05070a;color:#edf1f8;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;overflow:hidden}
#app{position:relative;width:100vw;height:100vh;height:100dvh;background:#05070a;display:flex;align-items:center;justify-content:center}
#stage{position:relative;width:100%;height:100%;overflow:hidden;background:#05070a}
#stage.ratio-9-16{width:min(100vw,56.25vh);width:min(100vw,56.25dvh);height:auto;aspect-ratio:9/16}
#stage.ratio-16-9{width:min(100vw,177.78vh);width:min(100vw,177.78dvh);height:auto;aspect-ratio:16/9}
#stage.ratio-1-1{width:min(100vw,100vh);width:min(100vw,100dvh);height:auto;aspect-ratio:1}
.visual{position:absolute;inset:0;background:#05070a;display:flex;align-items:center;justify-content:center;overflow:hidden}
.visual img,.visual video{width:100%;height:100%;object-fit:cover;display:block}
.kb{animation:kb 14s ease-in-out infinite alternate}.kb.zoom_in{animation:kbIn 12s ease-out forwards}.kb.zoom_out{animation:kbOut 12s ease-out forwards}
@keyframes kb{from{transform:scale(1.02) translateX(-3px)}to{transform:scale(1.09) translateY(-8px)}}
@keyframes kbIn{from{transform:scale(1)}to{transform:scale(1.12)}}@keyframes kbOut{from{transform:scale(1.12)}to{transform:scale(1)}}
.vignette{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 45%,transparent 45%,rgba(0,0,0,.7) 100%);pointer-events:none}
.level3{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 40%,#151b28,#05070a 70%)}
.level3card{max-width:78%;border:1px solid rgba(255,255,255,.12);background:rgba(10,14,20,.7);padding:26px;border-radius:12px;text-align:center}
.level3card .k{font-size:10px;letter-spacing:.3em;color:#e8b05c;margin-bottom:10px}.level3card h2{font-size:19px;margin:0 0 10px}.level3card p{color:#98a4bb;font-size:12px;line-height:1.8;margin:0}
#subtitle{position:absolute;left:0;right:0;bottom:7%;padding:0 24px;text-align:center;pointer-events:none;z-index:5}
.sub-speaker{font-size:11px;color:#e8b05c;letter-spacing:.1em;margin-bottom:6px}
.sub-text{display:inline-block;max-width:92%;padding:8px 16px;background:rgba(5,7,10,.62);border-radius:6px;font-size:15px;line-height:1.7;text-shadow:0 1px 4px #000;backdrop-filter:blur(4px)}
.sub-hint{font-size:9px;color:rgba(255,255,255,.35);margin-top:6px}
#hud{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;gap:8px;padding:max(10px,env(safe-area-inset-top)) 14px 10px;z-index:8;background:linear-gradient(180deg,rgba(0,0,0,.55),transparent);font-size:11px;transition:opacity .3s}
#hud.hide{opacity:.13}
#hud .title{font-weight:600;font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}#hud .sp{flex:1}#hud button{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);color:#dfe6f2;border-radius:99px;font-size:11px;padding:7px 10px;cursor:pointer;flex:none}
#choices{position:absolute;left:0;right:0;bottom:8%;z-index:9;display:flex;flex-direction:column;align-items:center;gap:8px;padding:0 18px}
.choice-head{font-size:10px;letter-spacing:.3em;color:#e8b05c;display:flex;align-items:center;gap:10px}
.choice-count{font-variant-numeric:tabular-nums;font-size:12px}
.choice{width:min(520px,100%);min-height:46px;display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:8px;border:1px solid rgba(232,176,92,.4);background:rgba(14,18,26,.88);color:#f2f5fa;font-size:13px;cursor:pointer;text-align:left;backdrop-filter:blur(8px)}
.choice:hover{border-color:#e8b05c;background:rgba(232,176,92,.14)}
.choice .letter{width:22px;height:22px;border-radius:50%;background:rgba(232,176,92,.2);color:#e8b05c;display:flex;align-items:center;justify-content:center;font-size:11px;flex:none}
.choice.locked{opacity:.4;border-style:dashed;cursor:not-allowed}
#interactions{position:absolute;inset:0;z-index:7}
.hotspot{position:absolute;transform:translate(-50%,-50%);background:none;border:none;cursor:pointer}
.hotspot .ring{display:block;width:26px;height:26px;border-radius:50%;border:2px solid #fbbf24;box-shadow:0 0 0 6px rgba(251,191,36,.15),0 0 18px rgba(251,191,36,.5);animation:pulse 1.8s infinite}
.hotspot .lab{position:absolute;left:32px;top:0;white-space:nowrap;font-size:11px;color:#fde8b8;background:rgba(5,7,10,.75);padding:3px 7px;border-radius:4px;border:1px solid rgba(251,191,36,.35)}
.hotspot.done .ring{border-color:#34d399;box-shadow:0 0 0 6px rgba(52,211,153,.12)}
@keyframes pulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.14);opacity:.7}}
.inv-foot{position:absolute;left:0;right:0;bottom:6%;display:flex;justify-content:space-between;align-items:center;padding:0 18px;gap:10px;z-index:9}
.inv-foot .btn2{padding:8px 14px;border-radius:6px;background:#e8b05c;color:#171209;border:none;font-weight:600;font-size:12px;cursor:pointer}
.inv-foot .btn2:disabled{opacity:.4;cursor:not-allowed}
.inv-count{font-size:11px;color:#c3ccdb;background:rgba(5,7,10,.6);padding:5px 10px;border-radius:99px}
#ai{position:absolute;left:0;right:0;bottom:0;z-index:9;padding:14px;background:linear-gradient(180deg,transparent,rgba(8,6,14,.92));}
.ai-panel{max-width:620px;margin:0 auto;border:1px solid rgba(192,132,252,.3);background:rgba(16,12,24,.9);border-radius:10px;padding:12px;backdrop-filter:blur(10px)}
.ai-head{display:flex;gap:8px;align-items:center;font-size:10px;color:#c084fc;margin-bottom:8px}
.ai-msgs{max-height:26vh;overflow:auto;display:flex;flex-direction:column;gap:6px;margin-bottom:8px}
.ai-msg{font-size:12px;line-height:1.6;padding:6px 9px;border-radius:6px;max-width:88%}
.ai-msg.npc{background:rgba(192,132,252,.12);border:1px solid rgba(192,132,252,.2);align-self:flex-start}
.ai-msg.player{background:rgba(94,200,216,.12);border:1px solid rgba(94,200,216,.2);align-self:flex-end}
.ai-row{display:flex;gap:8px}.ai-row input{flex:1;background:#0a0e16;border:1px solid rgba(255,255,255,.12);color:#edf1f8;border-radius:6px;padding:0 10px;height:34px;font-size:12px}
.ai-row button{background:#c084fc;border:none;color:#140b20;font-weight:600;border-radius:6px;padding:0 14px;cursor:pointer}
#evidence{position:absolute;inset:0;z-index:12;display:flex;align-items:center;justify-content:center;background:rgba(3,4,8,.72);padding:20px}
.ev-card{max-width:520px;background:#0d121b;border:1px solid rgba(251,191,36,.35);border-radius:12px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.6)}
.ev-k{font-size:10px;letter-spacing:.25em;color:#fbbf24;margin-bottom:6px}.ev-t{font-size:16px;font-weight:600;margin-bottom:8px}.ev-p{font-size:12px;line-height:1.8;color:#b9c3d4}
#ending{position:absolute;inset:0;z-index:14;display:flex;align-items:center;justify-content:center;background:rgba(3,4,8,.9);padding:24px}
.end-card{max-width:520px;text-align:center}.end-tag{font-size:11px;letter-spacing:.25em;color:#e8b05c;margin-bottom:10px}.end-card h2{font-size:26px;margin:0 0 12px}.end-card p{font-size:13px;line-height:1.9;color:#aeb8ca}.end-meta{font-size:11px;color:#77839a;margin:14px 0}
.end-card button{margin:4px;padding:9px 16px;border-radius:6px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#eef2f9;font-size:12px;cursor:pointer}
.end-card button.pri{background:#e8b05c;color:#171209;border:none;font-weight:600}
#world{position:absolute;inset:0;z-index:15;background:rgba(4,6,10,.96);overflow:auto;padding:22px}
#world h3{font-size:14px;margin:0 0 6px}#world .sub{font-size:11px;color:#77839a;margin-bottom:14px}
.wlist{display:flex;flex-direction:column;gap:6px;max-width:720px}
.witem{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid rgba(255,255,255,.08);border-radius:6px;font-size:12px}
.witem button{margin-left:auto;background:none;border:1px solid rgba(232,176,92,.4);color:#e8b05c;border-radius:4px;font-size:10px;padding:3px 8px;cursor:pointer}
#clip-start{position:absolute;z-index:12;left:50%;top:50%;transform:translate(-50%,-50%);border:0;border-radius:6px;padding:12px 20px;background:#f1c487;color:#1b1610;font-weight:700;cursor:pointer}
#clip-start:disabled{background:#302923;color:#eedcc5;cursor:default}
.fade{animation:fade .25s ease}@keyframes fade{from{opacity:0}to{opacity:1}}
@media (max-width:600px){.sub-text{font-size:13px}#hud{padding:8px 10px}}
</style></head><body><div id="app"><div id="stage"></div></div>
<script>var PROJECT = ${projectJson.replace(/</g, '\\u003c')};</script>
<script>
(function(){
${runtime}
var project = PROJECT;
var stage = document.getElementById('stage');
var state = { nodeId: project.entryNodeId, vars: initVars(), visited: [], inspected: {}, history: [], muted: false, line: 0, timer: null, videoTimer: null };
var els = {};
var clip = null;
var draftVoice = null;
var sceneToken = 0;
function initVars(){return initialVariables(project.variables);}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function nodeById(id){return project.nodes.find(function(node){return node.id===id;});}
function evalExpr(expr){return evaluateCondition(expr,state.vars);}
function applyChoiceState(effects){state.vars=applyEffects(effects||[],state.vars,project.variables).variables;}
function setAspect(){stage.className='ratio-'+project.aspect.replace(':','-');}
function visualFor(node){
  var html='';
  if(node.videoUrl){html='<video class="fade" src="'+esc(node.videoUrl)+'" preload="auto" playsinline></video>';}
  else if(node.keyframeUrl){html='<img class="kb '+(node.cameraMotion||'')+'" src="'+esc(node.keyframeUrl)+'">';}
  else {var sc=project.scenes.filter(function(s){return s.id===node.sceneId})[0];
    if(sc&&sc.referenceImageUrl)html='<img class="kb" src="'+esc(sc.referenceImageUrl)+'">';
    else html='<div class="level3"><div class="level3card"><div class="k">SCENE PREVIEW</div><h2>'+esc(node.title)+'</h2><p>'+esc(node.imagePrompt||'纯文字暗房预演')+'</p></div></div>';}
  return '<div class="visual">'+html+'</div><div class="vignette"></div>';
}
function render(){
  clearTimers();
  if(clip){clip.dispose();clip=null;}
  if(draftVoice){draftVoice.pause();draftVoice=null;}
  if(window.speechSynthesis)speechSynthesis.cancel();
  var currentToken=++sceneToken;
  var node=nodeById(state.nodeId); if(!node){return;}
  if(state.visited.indexOf(node.id)<0)state.visited.push(node.id);
  state.history.push({nodeId:node.id,title:node.title,vars:JSON.parse(JSON.stringify(state.vars)),inspected:JSON.parse(JSON.stringify(state.inspected))});
  state.line=0;
  state.aiMessages=[]; state.aiTurns=0;
  var scene=project.scenes.filter(function(s){return s.id===node.sceneId})[0];
  var bgm=scene&&scene.bgmUrl?'<audio id="bgm" src="'+esc(scene.bgmUrl)+'" loop autoplay></audio>':'';
  stage.innerHTML = visualFor(node) + bgm + '<div id="subtitle"></div><div id="hud"><span class="title">'+esc(node.title)+'</span><span class="sp"></span><button id="btn-world">❖ 世界树</button><button id="btn-mute">'+ (state.muted?'已静音':'声音') +'</button><button id="btn-restart">重玩</button></div><div id="interactions"></div><div id="overlay"></div>';
  var bgmEl=document.getElementById('bgm'); if(bgmEl){bgmEl.volume=0.14;bgmEl.muted=state.muted;bgmEl.play().catch(function(){});}
  els.subtitle=document.getElementById('subtitle'); els.hud=document.getElementById('hud');
  document.getElementById('btn-world').onclick=showWorld;
  document.getElementById('btn-mute').onclick=function(){
    state.muted=!state.muted;
    this.textContent=state.muted?'已静音':'声音';
    this.setAttribute('aria-pressed',String(state.muted));
    if(bgmEl){bgmEl.muted=state.muted;if(!state.muted)bgmEl.play().catch(function(){});}
    if(clip){clip.setMuted(state.muted);if(!state.muted&&video.paused&&!video.ended)clip.play();}
    if(draftVoice)draftVoice.muted=state.muted;
    if(state.muted&&window.speechSynthesis)speechSynthesis.cancel();
  };
  document.getElementById('btn-restart').onclick=function(){state.nodeId=project.entryNodeId;state.vars=initVars();state.visited=[];state.inspected={};state.history=[];render();};
  var video=stage.querySelector('video');
  if(video){
    var start=document.createElement('button');
    start.id='clip-start';
    start.textContent='播放本场';
    start.hidden=true;
    stage.appendChild(start);
    clip=bindSceneClip(video,{
      node:node, muted:state.muted, resolveAudio:function(ref){return ref;},
      onCue:function(index){
        if(currentToken!==sceneToken)return;
        var line=node.dialogue[index];
        if(!line){els.subtitle.innerHTML='';return;}
        var speaker=project.characters.find(function(item){return item.id===line.speakerId;});
        els.subtitle.innerHTML='<div class="sub-speaker">'+esc(speaker&&speaker.name)+'</div><div class="sub-text">'+esc(line.text)+'</div>';
      },
      onDecision:function(){if(currentToken===sceneToken)finish(node);},
      onStartRequired:function(required){start.hidden=!required;}
    });
    start.onclick=function(){clip.play();if(bgmEl)bgmEl.play().catch(function(){});};
    video.onerror=function(){start.hidden=false;start.disabled=true;start.textContent='此场视频无法播放';};
    clip.play();
  }else{
    playDialogue(node);
  }
}
function playDialogue(node){
  if(!node.dialogue||!node.dialogue.length){state.timer=setTimeout(function(){finish(node);},900);return;}
  state.line=0; showLine(node);
}
function showLine(node){
  var line=node.dialogue[state.line]; if(!line){finish(node);return;}
  var speaker=project.characters.filter(function(c){return c.id===line.speakerId})[0];
  els.subtitle.innerHTML='<div class="sub-speaker">'+(speaker?esc(speaker.name):'')+'</div><div class="sub-text">'+esc(line.text)+'</div><div class="sub-hint">点击字幕继续</div>';
  els.subtitle.onclick=function(){advance(node);};
  var token=sceneToken,index=state.line;
  function nextLine(){if(token===sceneToken&&index===state.line)advance(node);}
  function timed(){if(token===sceneToken&&index===state.line&&!state.timer)state.timer=setTimeout(nextLine,line.durationMs||Math.max(1800,line.text.length*190));}
  if(!state.muted&&line.audioUrl){
    draftVoice=new Audio(line.audioUrl);
    draftVoice.onended=nextLine;
    draftVoice.onerror=timed;
    draftVoice.play().catch(timed);
  }else if(!state.muted&&window.speechSynthesis){try{
    var u=new SpeechSynthesisUtterance(line.text);u.lang='zh-CN';u.rate=1;
    speechSynthesis.cancel();u.onend=nextLine;u.onerror=timed;speechSynthesis.speak(u);
  }catch(e){timed();}}
  else timed();
}
function advance(node){
  clearTimers(); if(window.speechSynthesis)speechSynthesis.cancel();
  if(draftVoice){draftVoice.pause();draftVoice=null;}
  state.line++; if(state.line<node.dialogue.length)showLine(node); else finish(node);
}
function finish(node){
  clearTimers();
  if(node.type==='ending'){showEnding(node);return;}
  if(node.type==='investigation'){showInvestigation(node);return;}
  if(node.type==='ai_dialogue'){showAI(node);return;}
  showChoices(node);
}
function clearTimers(){if(state.timer){clearTimeout(state.timer);state.timer=null;}if(state.interval){clearInterval(state.interval);state.interval=null;}if(state.videoTimer){clearTimeout(state.videoTimer);state.videoTimer=null;}}
function go(target,actionText){
  var node=nodeById(state.nodeId);
  if(actionText)state.history.push({nodeId:node.id,title:node.title,action:actionText,vars:JSON.parse(JSON.stringify(state.vars)),inspected:JSON.parse(JSON.stringify(state.inspected))});
  state.nodeId=target; render();
}
function showChoices(node){
  var choices=(node.type==='investigation'?node.investigationChoices:node.choices)||[];
  var avail=choices.filter(function(c){return evalExpr(c.condition);});
  if(!avail.length){
    document.getElementById('interactions').innerHTML='<div id="choices"><p>当前没有可用选项，请返回世界树或重玩。</p></div>';
    return;
  }
  var html='<div id="choices"><div class="choice-head">做出选择'+(node.timeoutSeconds>0?'<span class="choice-count" id="cd">'+node.timeoutSeconds.toFixed(1)+'s</span>':'')+'</div>';
  avail.forEach(function(c,i){
    var letter=String.fromCharCode(65+i);
    html+='<button class="choice" data-id="'+esc(c.id)+'"><span class="letter">'+letter+'</span><span>'+esc(c.label)+'</span></button>';
  });
  html+='</div>';
  var inter=document.getElementById('interactions'); inter.innerHTML=html;
  inter.querySelectorAll('.choice').forEach(function(btn){btn.onclick=function(){var c=avail.filter(function(x){return x.id===btn.getAttribute('data-id')})[0];if(!c)return;applyChoiceState(c.effects);go(c.targetNodeId,'抉择：'+c.label);};});
  if(node.timeoutSeconds>0){
    var started=Date.now();
    state.interval=setInterval(function(){
      var left=node.timeoutSeconds-(Date.now()-started)/1000;
      var el=document.getElementById('cd'); if(el)el.textContent=Math.max(0,left).toFixed(1)+'s';
      if(left<=0){clearTimers();var def=avail.filter(function(c){return c.isDefaultOnTimeout})[0]||avail[0];if(def){applyChoiceState(def.effects);go(def.targetNodeId,'超时默认：'+def.label);}}
    },100);
  }
}
function showInvestigation(node){
  var inter=document.getElementById('interactions');
  var done=state.inspected[node.id]||[];
  var html='';
  node.hotspots.forEach(function(hs,idx){
    var isDone=done.indexOf(hs.id)>=0;
    html+='<button class="hotspot'+(isDone?' done':'')+'" style="left:'+hs.xPct+'%;top:'+hs.yPct+'%" data-id="'+hs.id+'"><span class="ring"></span><span class="lab">'+(hs.requiredToProceed?'★ ':'')+esc(hs.label)+'</span></button>';
  });
  var req=node.hotspots.filter(function(h){return h.requiredToProceed;});
  var all=req.every(function(h){return done.indexOf(h.id)>=0;});
  html+='<div class="inv-foot"><span class="inv-count">已搜集 '+done.length+' / '+node.hotspots.length+' · 必查 '+req.length+'</span><button class="btn2" id="inv-done" '+(all?'':'disabled')+'>'+(all?'结束勘查 · 推进剧情 →':'请先点击光点勘查关键物证')+'</button></div>';
  inter.innerHTML=html;
  inter.querySelectorAll('.hotspot').forEach(function(btn){
    btn.onclick=function(){
      var hs=node.hotspots.filter(function(h){return h.id===btn.getAttribute('data-id')})[0]; if(!hs)return;
      var list=state.inspected[node.id]||[];
      if(list.indexOf(hs.id)<0){state.inspected[node.id]=list.concat(hs.id);applyChoiceState(hs.effects);}
      var ov=document.getElementById('overlay');
      ov.innerHTML='<div id="evidence" style="position:absolute;inset:0;z-index:12;display:flex;align-items:center;justify-content:center;background:rgba(3,4,8,.72);padding:20px"><div class="ev-card"><div class="ev-k">EVIDENCE</div><div class="ev-t">'+esc(hs.label)+'</div><div class="ev-p">'+esc(hs.inspectText)+'</div><div style="margin-top:12px;text-align:right"><button class="btn2" id="ev-close" style="padding:6px 12px;background:#e8b05c;border:none;border-radius:5px;color:#171209;cursor:pointer">收起</button></div></div></div>';
      document.getElementById('ev-close').onclick=function(){ov.innerHTML='';};
      showInvestigation(node);
    };
  });
  var btn=document.getElementById('inv-done');
  if(btn)btn.onclick=function(){
    if(node.investigationChoices&&node.investigationChoices.length){state.nodeId=node.id; showChoices({type:'investigation',investigationChoices:node.investigationChoices,timeoutSeconds:0});}
    else if(node.nextNodeIdAfterInvestigation){go(node.nextNodeIdAfterInvestigation,'结束勘查');}
  };
}
function showAI(node){
  var inter=document.getElementById('interactions');
  var msgs=state.aiMessages||[];
  if(!msgs.length){msgs=[{role:'npc',text:node.openingLine||'你只有三句话的时间。'}];state.aiMessages=msgs;state.aiTurns=0;}
  inter.innerHTML='<div id="ai"><div class="ai-panel"><div class="ai-head"><span>◆ 心理交锋检定</span><span class="sp" style="flex:1"></span><span>剩余 '+(node.maxTurns-state.aiTurns)+' / '+node.maxTurns+'</span></div><div class="ai-msgs">'+msgs.map(function(m){return '<div class="ai-msg '+m.role+'">'+esc(m.text)+'</div>';}).join('')+'</div><div class="ai-row"><input id="ai-input" placeholder="自由键入质问、套话、利益交换或心理施压…"><button id="ai-send">发送</button></div></div></div>';
  document.getElementById('ai-send').onclick=sendAI;
  document.getElementById('ai-input').onkeydown=function(e){if(e.key==='Enter')sendAI();};
  function sendAI(){
    var input=document.getElementById('ai-input'); var text=input.value.trim(); if(!text)return;
    var msg=q=>{var ms=state.aiMessages||[];ms.push(q);state.aiMessages=ms;};
    msg({role:'player',text:text}); input.value='';
    function kw(t){
      var s=String(t||''); var punct='，。！？、；：（）【】“”‘’';
      for(var p=0;p<punct.length;p++) s=s.split(punct.charAt(p)).join(' ');
      var segs=s.split(' '); var out=[];
      for(var i=0;i<segs.length;i++){var seg=segs[i]; if(!seg)continue; if(seg.length>1)out.push(seg); for(var j=0;j<seg.length-1;j++){var g=seg.slice(j,j+2); if('的了和与或在被把让或'.indexOf(g.charAt(0))>=0)continue; out.push(g);}}
      return out;
    }
    var matched=null,best=0;
    (node.outcomes||[]).forEach(function(o){
      var words=kw(o.rubric).concat(kw(o.label)); var score=0; var seen={};
      words.forEach(function(w){if(w.length<2||seen[w])return; if(text.indexOf(w)>=0){seen[w]=1;score+=w.length>=4?3:(w.length===3?2:1);}});
      if(score>best){best=score;matched=o;}
    });
    var hit=matched&&best>=2;
    var reply=hit?'……你是有备而来。':['说下去，我在听。','这不算回答。换一个说法。','如果这就是你的底牌，那我们可以结束了。'][state.aiTurns%3];
    msg({role:'npc',text:reply}); state.aiTurns++;
    renderAIMsgs(node);
    if(hit){setTimeout(function(){applyChoiceState(matched.effects);go(matched.targetNodeId,'AI 判定：'+matched.label);},1250);}
    else if(state.aiTurns>=node.maxTurns){setTimeout(function(){if(node.fallbackTargetNodeId)go(node.fallbackTargetNodeId,'AI 轮尽保底');},1000);}
  }
  function renderAIMsgs(node){
    var box=inter.querySelector('.ai-msgs'); if(!box)return;
    box.innerHTML=(state.aiMessages||[]).map(function(m){return '<div class="ai-msg '+m.role+'">'+esc(m.text)+'</div>';}).join('');
    box.scrollTop=box.scrollHeight;
    var input=document.getElementById('ai-input'); if(input)input.focus();
  }
}
function showEnding(node){
  var tag=node.endingTag||'normal';
  var label={true:'TRUE ENDING · 隐藏真结局',good:'GOOD ENDING · 圆满结局',normal:'NORMAL ENDING · 普通结局',bad:'BAD ENDING · 失败结局'}[tag]||'ENDING';
  var inter=document.getElementById('interactions');
  inter.innerHTML='<div id="ending"><div class="end-card"><div class="end-tag">— '+esc(label)+' —</div><h2>'+esc(node.title)+'</h2><p>'+esc(node.summary||'')+'</p><div class="end-meta">已探索 '+state.visited.length+' / '+project.nodes.length+' 场</div><button class="pri" id="replay">重玩本剧</button><button id="tree">回溯故事线</button></div></div>';
  document.getElementById('replay').onclick=function(){state.nodeId=project.entryNodeId;state.vars=initVars();state.visited=[];state.inspected={};state.history=[];state.aiMessages=[];render();};
  document.getElementById('tree').onclick=showWorld;
}
function showWorld(){
  var ov=document.getElementById('overlay'); if(!ov){ov=document.createElement('div');ov.id='overlay';stage.appendChild(ov);}
  var html='<div id="world"><h3>命运世界树</h3><div class="sub">探索度 '+Math.round(state.visited.length/project.nodes.length*100)+'%（'+state.visited.length+'/'+project.nodes.length+' 场）</div><div class="wlist">';
  project.nodes.forEach(function(n){
    var known=state.visited.indexOf(n.id)>=0;
    html+='<div class="witem">'+(known?esc(n.title):'？？？ 未知命运分支')+(known&&n.id!==state.nodeId?'<button data-id="'+n.id+'">回溯</button>':'')+'</div>';
  });
  html+='</div><div style="margin-top:16px"><button class="btn2" id="world-close" style="padding:7px 14px;background:#e8b05c;border:none;border-radius:5px;color:#171209;cursor:pointer">关闭</button></div></div>';
  ov.innerHTML=html;
  document.getElementById('world-close').onclick=function(){ov.innerHTML='';};
  ov.querySelectorAll('.witem button').forEach(function(b){b.onclick=function(){var id=b.getAttribute('data-id');var cp=null;for(var i=state.history.length-1;i>=0;i--){if(state.history[i].nodeId===id){cp=state.history[i];break;}}if(cp){state.nodeId=id;state.vars=JSON.parse(JSON.stringify(cp.vars));state.inspected=JSON.parse(JSON.stringify(cp.inspected||{}));state.aiMessages=[];ov.innerHTML='';render();}};});
}
setAspect();
render();
window.addEventListener('resize',setAspect);
})();
</script></body></html>`;
}

function escapeHtml(text: string): string {
  return (text || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

/* ------------------------------------------------------------------ */
/* H5 导出                                                             */
/* ------------------------------------------------------------------ */

export async function buildH5ReleaseZip(
  project: StoryProject,
  onProgress?: (p: number, label?: string) => void,
  options: { requireComplete?: boolean } = {},
): Promise<{ blob: Blob; filename: string }> {
  if (options.requireComplete) {
    const lint = lintStoryProject(project);
    if (lint.errorCount || !lint.totalEndings || lint.reachableEndings !== lint.totalEndings) {
      throw new Error('存在断线、不可达结局或分支条件错误，修正后可发布');
    }
    const { missing } = getReleaseCoverage(project);
    if (missing.length) throw new Error(`以下场次尚未采用视频：${missing.map((node) => node.title).join('、')}`);
  }

  const pruned = pruneUnreachable(project);
  const { assets, refMap } = await collectAssets(pruned, onProgress);
  if (options.requireComplete) {
    const videoRefs = new Set(assets.filter((asset) => asset.mediaType.startsWith('video/'))
      .map((asset) => asset.ref));
    const unreadable = pruned.nodes.filter((node) => !node.videoUrl || !videoRefs.has(node.videoUrl));
    if (unreadable.length) throw new Error(`以下成片文件无法读取：${unreadable.map((node) => node.title).join('、')}`);
  }
  const exported = rewriteMedia(pruned, refMap);
  // 注释字段与内部媒体引用清空
  exported.nodes = exported.nodes.map((n) => ({
    ...n,
    takes: [],
    keyframeTakeUrls: [],
    lastFrameUrl: undefined,
  }));
  const json = JSON.stringify(exported);
  onProgress?.(68, '正在生成播放器');
  const html = buildPlayerHtml(json.replace(/</g, '\\u003c'), exported.title);
  const files: Record<string, Uint8Array> = {
    'index.html': new TextEncoder().encode(html),
    'project.json': new TextEncoder().encode(JSON.stringify(exported, null, 2)),
  };
  assets.forEach((asset) => {
    files[asset.path] = asset.bytes;
  });
  onProgress?.(82, '正在压缩打包');
  const zipped = zipSync(files, { level: 6 });
  onProgress?.(100, '完成');
  const slug = slugify(exported.title, 'idrama');
  return { blob: new Blob([zipped], { type: 'application/zip' }), filename: `${slug}-h5-release.zip` };
}

/* ------------------------------------------------------------------ */
/* 番茄 / 红果提审包                                                   */
/* ------------------------------------------------------------------ */

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function effectsJson(node: StoryNode, effects: Array<{ variable: string; expression: string }>): string {
  const obj: Record<string, string> = {};
  for (const e of effects) obj[e.variable] = e.expression;
  return JSON.stringify(obj);
}

function clipName(index: number, node: StoryNode): string {
  return `ep01_node${String(index + 1).padStart(2, '0')}_${slugify(node.title, 'scene')}.mp4`;
}

export function buildNodeSrt(node: StoryNode): string {
  const lines = node.dialogue;
  let cursor = 300;
  const fmt = (ms: number) => {
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const s = Math.floor((ms % 60_000) / 1000);
    const msPart = ms % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msPart).padStart(3, '0')}`;
  };
  return lines
    .map((line, i) => {
      const start = line.startMs ?? cursor;
      const end = line.endMs ?? start + (line.durationMs || Math.max(1200, line.text.length * 190));
      cursor = end + 180;
      return `${i + 1}\n${fmt(start)} --> ${fmt(end)}\n${line.text}\n`;
    })
    .join('\n');
}

export const INTERACTION_CSV_HEADER = ['章节', '标准切片文件名', '节点ID', '节点标题', '交互类型', '建议触发时间点(ms)', '倒计时(s)', '分支序号', '选项文案/检定标签', '解锁条件(Condition)', '变量变更(Effects)', '是否超时默认项', '跳转目标节点ID', '跳转目标切片文件名', '视频模型溯源'];

export function buildInteractionRows(project: StoryProject): string[][] {
  const nodes = project.nodes;
  const nodeIndex = new Map(nodes.map((n, i) => [n.id, i]));
  const rows: string[][] = [];
  for (const node of nodes) {
    const chapter = project.chapters.find((c) => c.id === node.chapterId)?.title || '第 1 幕';
    const clip = clipName(nodeIndex.get(node.id) || 0, node);
    const trigger = Math.max(1000, Math.round((node.durationSec || 5) * 1000 - 400));
    if (node.type === 'video_scene') {
      node.choices.forEach((choice, i) => {
        const target = nodes.find((n) => n.id === choice.targetNodeId);
        rows.push([
          chapter, clip, node.id, node.title, 'video_scene', String(trigger), String(node.timeoutSeconds),
          `OPT_${i + 1}`, choice.label, choice.condition || '', effectsJson(node, choice.effects),
          choice.isDefaultOnTimeout ? 'YES' : 'NO', choice.targetNodeId,
          target ? clipName(nodeIndex.get(target.id) || 0, target) : '',
          node.videoProducedModel || node.producedModel || project.defaults.videoModel,
        ]);
      });
      if (node.choices.length === 0) {
        rows.push([chapter, clip, node.id, node.title, 'video_scene', String(trigger), String(node.timeoutSeconds), 'OPT_1', '继续', '', '{}', 'YES', '', '', node.videoProducedModel || project.defaults.videoModel]);
      }
    } else if (node.type === 'investigation') {
      const target = node.nextNodeIdAfterInvestigation || node.investigationChoices[0]?.targetNodeId || '';
      const targetNode = nodes.find((n) => n.id === target);
      rows.push([
        chapter, clip, node.id, node.title, 'investigation', String(trigger), '0', 'INVESTIGATION_DONE',
        `集齐 ${node.hotspots.filter((h) => h.requiredToProceed).length} 处必查物证`,
        node.hotspots.map((h) => h.label).join(' / '), '{}', 'NO', target,
        targetNode ? clipName(nodeIndex.get(targetNode.id) || 0, targetNode) : '',
        node.videoProducedModel || project.defaults.videoModel,
      ]);
      node.investigationChoices.forEach((choice, i) => {
        rows.push([chapter, clip, node.id, node.title, 'investigation', String(trigger), '0', `INV_OPT_${i + 1}`, choice.label, choice.condition || '', effectsJson(node, choice.effects), choice.isDefaultOnTimeout ? 'YES' : 'NO', choice.targetNodeId, '', node.videoProducedModel || '']);
      });
    } else if (node.type === 'ai_dialogue') {
      node.outcomes.forEach((outcome, i) => {
        rows.push([chapter, clip, node.id, node.title, 'ai_dialogue', String(trigger), String(node.maxTurns), `AI_${i + 1}`, outcome.label, outcome.rubric, effectsJson(node, outcome.effects), 'NO', outcome.targetNodeId, '', node.videoProducedModel || '']);
      });
      if (node.fallbackTargetNodeId) {
        rows.push([chapter, clip, node.id, node.title, 'ai_dialogue', String(trigger), String(node.maxTurns), 'AI_FALLBACK', '轮尽保底', '', '{}', 'NO', node.fallbackTargetNodeId, '', node.videoProducedModel || '']);
      }
    } else if (node.type === 'ending') {
      rows.push([chapter, clip, node.id, node.title, 'ending', String(trigger), '0', `ENDING_${(node.endingTag || 'normal').toUpperCase()}`, node.summary || node.title, '', '{}', 'NO', '', '', node.videoProducedModel || '']);
    }
  }
  return rows;
}

export function buildInteractionCsvFromRows(rows: string[][]): string {
  return '\uFEFF' + [INTERACTION_CSV_HEADER, ...rows].map((r) => r.map((cell) => csvEscape(cell)).join(',')).join('\r\n');
}

export function buildInteractionCsv(project: StoryProject): string {
  return buildInteractionCsvFromRows(buildInteractionRows(project));
}

export async function buildFanqieZip(project: StoryProject, lint: LintReport, onProgress?: (p: number, label?: string) => void): Promise<{ blob: Blob; filename: string }> {
  const pruned = pruneUnreachable(project);
  const { assets, refMap } = await collectAssets(pruned, onProgress);
  const exported = rewriteMedia(pruned, refMap);
  const nodes = exported.nodes;
  const nodeIndex = new Map(nodes.map((n, i) => [n.id, i]));
  const rows = buildInteractionRows(exported);
  const csv = buildInteractionCsvFromRows(rows);

  const aigcModels = Array.from(
    new Set([
      exported.defaults.videoModel,
      exported.defaults.imageModel,
      exported.defaults.chatModel,
      exported.defaults.ttsModel,
      exported.defaults.musicModel,
      ...nodes.map((n) => n.videoProducedModel || '').filter(Boolean),
      ...nodes.map((n) => n.producedModel || '').filter(Boolean),
    ]),
  );

  const nodeMap = {
    protocol: 'fanqie-interactive-drama-submission/v1',
    project: { id: exported.id, title: exported.title, genre: exported.genre, aspect: exported.aspect, synopsis: exported.synopsis },
    targetResolution: { width: 1080, height: 1920 },
    entryClipFile: (() => {
      const entry = nodes.find((n) => n.id === exported.entryNodeId);
      return entry ? clipName(nodeIndex.get(entry.id) || 0, entry) : '';
    })(),
    aigcContentDeclaration: { isAigcGenerated: true, modelsUsed: aigcModels },
    variables: exported.variables,
    generatedAt: new Date().toISOString(),
    nodes: nodes.map((n) => ({
      nodeId: n.id,
      title: n.title,
      type: n.type,
      chapterId: n.chapterId,
      clipFile: clipName(nodeIndex.get(n.id) || 0, n),
      durationSec: n.durationSec,
      dialogue: n.dialogue.map((l) => ({ speakerId: l.speakerId, text: l.text, startMs: l.startMs, endMs: l.endMs })),
      choices: n.choices,
      hotspots: n.hotspots,
      outcomes: n.outcomes,
      endingTag: n.endingTag,
    })),
  };

  const report = buildQaReport(exported, lint, rows.length);
  const files: Record<string, Uint8Array> = {
    'interaction_events.csv': new TextEncoder().encode(csv),
    'node_map.json': new TextEncoder().encode(JSON.stringify(nodeMap, null, 2)),
    'qa_compliance_report.md': new TextEncoder().encode(report),
    'qa_compliance_report.json': new TextEncoder().encode(JSON.stringify({ compliance: { errors: lint.errorCount, warnings: lint.warningCount }, balance: lint.balance, lintIssues: lint.issues }, null, 2)),
    'scripts/transcode_fanqie_1080x1920.sh': new TextEncoder().encode(TRANSCODE_SCRIPT),
  };
  for (const node of nodes) {
    const idx = nodeIndex.get(node.id) || 0;
    const clip = clipName(idx, node);
    const srt = buildNodeSrt(node);
    if (srt.trim()) files[`subtitles/${clip.replace(/\.mp4$/, '.srt')}`] = new TextEncoder().encode(srt);
  }
  // 媒体资产按目录归档
  for (const asset of assets) {
    let target = asset.path.replace(/^assets\//, '');
    if (asset.path.includes('vid_')) target = `videos/${asset.path.split('/').pop()}`;
    else if (asset.path.includes('kf_') || asset.path.includes('lf_')) target = `keyframes/${asset.path.split('/').pop()}`;
    else if (asset.path.includes('tts_')) target = `audios/${asset.path.split('/').pop()}`;
    else if (asset.path.includes('poster_')) target = `posters/${asset.path.split('/').pop()}`;
    else target = `assets/${asset.path.split('/').pop()}`;
    files[target] = asset.bytes;
  }
  onProgress?.(88, '正在压缩提审四件套');
  const zipped = zipSync(files, { level: 6 });
  onProgress?.(100, '完成');
  const slug = slugify(exported.title, 'idrama');
  return { blob: new Blob([zipped], { type: 'application/zip' }), filename: `${slug}-fanqie-submission.zip` };
}

export function buildQaReport(project: StoryProject, lint: LintReport, eventRows: number): string {
  const endingLines = lint.balance.endingStats
    .map((e) => `| ${e.title} | ${e.tag.toUpperCase()} | ${e.paths} | ${e.percent}% | ${e.shortest} |`)
    .join('\n');
  const deadlocks = lint.balance.deadlocks.length
    ? lint.balance.deadlocks.map((d) => `- 「${d.nodeTitle}」的「${d.choiceLabel}」：${d.condition}（${d.range}）`).join('\n')
    : '- 无';
  return `# 互动剧提审自检报告

生成时间：${new Date().toLocaleString('zh-CN')}
剧目：${project.title}
画幅：${project.aspect}
节点数：${project.nodes.length}
结局数：${project.nodes.filter((n) => n.type === 'ending').length}

## 一、五维准入核验

| 维度 | 结果 | 说明 |
| --- | --- | --- |
| 竖屏画幅与 1080P | ${project.aspect === '9:16' ? '通过' : '需对齐'} | 工程画幅 ${project.aspect}，建议导出前使用「一键切为 9:16 · 1080p」 |
| 拓扑闭环与多结局可达性 | ${lint.errorCount === 0 && lint.reachableEndings === lint.totalEndings ? '通过' : '需修复'} | 错误 ${lint.errorCount} 项，可达结局 ${lint.reachableEndings}/${lint.totalEndings} |
| 倒计时与超时默认项 | ${project.nodes.filter((n) => n.type === 'video_scene').every((n) => n.timeoutSeconds > 0 && n.choices.some((c) => c.isDefaultOnTimeout)) ? '通过' : '需补齐'} | 剧情抉择场需具备倒计时与超时默认项 |
| 剧集体量 | ${project.nodes.length >= 5 ? '通过' : '建议扩充'} | 共 ${project.nodes.length} 场，交互事件 ${eventRows} 条 |
| AIGC 合成标识 | 就绪 | 已在 node_map.json 中声明 isAigcGenerated 与 modelsUsed |

## 二、多结局可达性精算

- 完整通关路径：${lint.balance.totalPaths} 条
- 单局步数区间：${lint.balance.minSteps} ~ ${lint.balance.maxSteps}
- 可达结局：${lint.balance.reachableEndings}/${lint.balance.totalEndings}

| 结局 | 品级 | 路径数 | 占比 | 最短步数 |
| --- | --- | --- | --- | --- |
${endingLines}

### 数值死锁

${deadlocks}

## 三、AIGC 声明与转码说明

- 本作品包含 AI 生成 / 合成内容，提审时请勾选对应标识。
- 解压后在本地执行 \`bash scripts/transcode_fanqie_1080x1920.sh\`，脚本将按 1080×1920、30fps、GOP=30、H.264 CRF19 与 AAC-LC 48kHz 标准压制，并烧录 MarginV=68 的竖屏安全区字幕。
`;
}

const TRANSCODE_SCRIPT = `#!/usr/bin/env bash
set -euo pipefail
# 番茄 / 红果竖屏互动短剧标准转码脚本
# 用法：bash scripts/transcode_fanqie_1080x1920.sh
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IN_DIR="$ROOT/videos"
SUB_DIR="$ROOT/subtitles"
OUT_DIR="$ROOT/videos_fanqie_ready"
mkdir -p "$OUT_DIR"

for f in "$IN_DIR"/*.mp4; do
  [ -e "$f" ] || continue
  base="$(basename "$f" .mp4)"
  srt="$SUB_DIR/$base.srt"
  out="$OUT_DIR/$base.mp4"
  if [ -f "$srt" ]; then
    ffmpeg -y -i "$f" -vf "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,subtitles='$srt':force_style='FontSize=22,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=1,Shadow=1,MarginV=68'" \\
      -r 30 -c:v libx264 -crf 19 -maxrate 6M -bufsize 12M -g 30 -keyint_min 30 -sc_threshold 0 -pix_fmt yuv420p \\
      -c:a aac -ar 48000 -ac 2 -b:a 192k -movflags +faststart "$out"
  else
    ffmpeg -y -i "$f" -vf "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black" \\
      -r 30 -c:v libx264 -crf 19 -maxrate 6M -bufsize 12M -g 30 -keyint_min 30 -sc_threshold 0 -pix_fmt yuv420p \\
      -c:a aac -ar 48000 -ac 2 -b:a 192k -movflags +faststart "$out"
  fi
  echo "已压制：$out"
done
echo "全部完成，输出目录：$OUT_DIR"
`;

// 开发期调试钩子：便于在浏览器控制台审计导出产物（生产构建不生效）
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __idramaExporter?: unknown }).__idramaExporter = {
    buildH5ReleaseZip,
    buildFanqieZip,
    lintStoryProject,
    unzipSync,
  };
}
