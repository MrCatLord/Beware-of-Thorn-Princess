/* QQMusic — independent Surge JSC implementation.
 * No external runtime dependencies. See README.md for protocol limits.
 * Arguments: Capture,Notify,Green,Coins,Tasks,Refresh,Action; optional Treasure.
 */
(function () {
'use strict';
const KEY = 'qqmusic_minis_v2';
const MINI = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
const APP = 'https://u6.y.qq.com/cgi-bin/musics.fcg';
const SIGN = 'music.actCenter.ActCenterSignNewSvr';
const TASK = 'music.activeCenter.ActTaskNewSvr';
const PATTERN = /^https:\/\/(?:u|u6|u9)\.y\.qq\.com\/cgi-bin\/music[us]\.fcg(?:[?#]|$)/;
const opts = argumentsOf(typeof $argument === 'undefined' ? '' : $argument);
const lines = [];
const started = Date.now();
let calls = 0, claims = 0, confirmed = 0, stopped = false;
function argumentsOf(raw) {
  const out = {Capture:true,Notify:true,Green:true,Coins:true,Tasks:true,Refresh:true,Treasure:false,Action:'run'};
  const pairs = typeof raw === 'object' && raw ? Object.keys(raw).map(k => [k,raw[k]]) : String(raw).split('&').filter(Boolean).map(s => {
    const i = s.indexOf('='); return [s.slice(0,i < 0 ? s.length : i), i < 0 ? '' : s.slice(i+1)];
  });
  pairs.forEach(([k,v]) => { if (!(k in out)) return;
    try { v = decodeURIComponent(String(v)); } catch (_) { v = ''; }
    if (k === 'Action') out.Action = v;
    else if (/^(true|false)$/i.test(v)) out[k] = v.toLowerCase() === 'true';
    else out.Action = 'invalid';
  });
  return out;
}
function obj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function text(v) { return typeof v === 'string' && v.length > 0 && v.length <= 8192 && !/[\r\n;]/.test(v); }
function id(v) { return (typeof v === 'string' || typeof v === 'number') && /^[A-Za-z0-9_-]{1,100}$/.test(String(v)); }
function uin(v) { const s = String(v == null ? '' : v).replace(/^o/i,'').replace(/^0+/,''); return /^\d+$/.test(s) && Number.isSafeInteger(Number(s)) && Number(s)>0 ? s : ''; }
function bool(v) { return v === true || v === 1 ? true : v === false || v === 0 ? false : null; }
function amount(v) { return (typeof v === 'number' || typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v)) && Number.isFinite(Number(v)) && Number(v)>=0 && Number(v)<=1e9 ? Number(v) : null; }
function list(v) { return Array.isArray(v) ? v : obj(v) ? Object.keys(v).map(k=>v[k]) : []; }
function read() { try { const v = JSON.parse($persistentStore.read(KEY) || 'null'); return obj(v) ? v : {}; } catch (_) { return {}; } }
function clean(v) {
  const r = {uin:uin(v.uin),authst:text(v.authst)?v.authst:''};
  ['refresh_key','login_type','coin_act_id','coin_scene_id','task_act_id','timer_module_id'].forEach(k=>{
    if (k === 'login_type' ? /^[12]$/.test(String(v[k])) : k === 'refresh_key' ? text(v[k]) : id(v[k])) r[k] = String(v[k]);
  }); return r;
}
function save(v) { if ($persistentStore.write(JSON.stringify(clean(v)), KEY) !== true) throw new Error('保存失败'); }
function notify(body) { if (opts.Notify) $notification.post('QQ音乐 v2','',body); }
function finish() {
  if (lines.length) { const safe = lines.join('\n'); console.log(safe); notify(safe); }
  $done({});
}
function parseBody(raw) {
  if (obj(raw)) return raw;
  if (typeof raw !== 'string' || raw.length > 262144) return {};
  try { const v = JSON.parse(raw); return obj(v) ? v : {}; } catch (_) {}
  const pair = raw.split('&').find(s => /^(data|req)=/.test(s));
  if (pair) { try { return parseBody(decodeURIComponent(pair.slice(pair.indexOf('=')+1).replace(/\+/g,' '))); } catch (_) {} }
  return {};
}
function capture() {
  // opts.Capture is checked BEFORE accessing any request property or storage.
  if (!opts.Capture) return;
  const req = $request;
  if (!req || typeof req.url !== 'string' || !PATTERN.test(req.url)) return;
  const bodies = [parseBody(req.body)];
  const q = req.url.match(/[?&]data=([^&#]*)/);
  if (q) { try { bodies.push(parseBody(decodeURIComponent(q[1]))); } catch (_) {} }
  const values = {uin:[],authst:[],refresh_key:[],login_type:[],tme_login_type:[]};
  const add = (k,v) => { if (v !== undefined && v !== null && String(v) !== '') values[k].push(String(v)); };
  const headers = req.headers || {};
  Object.keys(headers).filter(k=>k.toLowerCase()==='cookie').forEach(k=>{
    const raw = (Array.isArray(headers[k]) ? headers[k] : [headers[k]]).join(';');
    const normalized = String(raw).replace(/(?:^|[;\r\n,]\s*)cookie\s*:\s*/gi,';');
    const re = /(?:^|[;\r\n,])\s*(uin|qqmusic_uin|qm_keyst|musickey|refresh_key|tmeLoginType|login_type)\s*=\s*([^;\r\n,]*)/gi;
    let m;
    while ((m = re.exec(normalized))) {
      const key = m[1].toLowerCase();
      const value=m[2].trim();
      if ((key==='tmelogintype'||key==='login_type') && !/^[12]$/.test(value)) continue;
      add(key==='uin'||key==='qqmusic_uin'?'uin':key==='qm_keyst'||key==='musickey'?'authst':key==='refresh_key'?'refresh_key':key==='tmelogintype'?'tme_login_type':'login_type',value);
    }
  });
  bodies.forEach(b=> { if (obj(b.comm)) {
    if (uin(b.comm.uin)) add('uin',b.comm.uin); // Anonymous comm.uin=0 is not an identity.
    add('authst',b.comm.authst);
    if (/^[12]$/.test(String(b.comm.tmeLoginType))) add('tme_login_type',b.comm.tmeLoginType);
  } });
  // tmeLoginType is the observed music Login channel type. Never merge it with login_type.
  if (values.tme_login_type.length) values.login_type=values.tme_login_type.slice();
  delete values.tme_login_type;
  const fresh = {};
  Object.keys(values).forEach(k=>{
    const vs = Array.from(new Set(values[k].map(v=>k==='uin'?uin(v):v)));
    if (vs.length>1 || vs.some(v=>!v)) throw new Error('捕获材料冲突');
    if (vs.length) fresh[k]=vs[0];
  });
  if (!uin(fresh.uin) || !text(fresh.authst)) { lines.push('凭据未获取：请求缺少必要材料。'); return; }
  const old = clean(read());
  const same = old.uin===fresh.uin && (!fresh.login_type || !old.login_type || fresh.login_type===old.login_type);
  const next = Object.assign({},same?old:{},fresh);
  bodies.forEach(b=>Object.keys(b).forEach(k=>{
    const r=b[k]; if (!obj(r) || !obj(r.param)) return;
    const p=r.param;
    if (r.module===SIGN && ['GetSignInSummary','GetSignInTaskList','SignIn'].includes(r.method) && id(p.ActID) && p.ActID!=='Z156KEu') {
      next.coin_act_id=String(p.ActID); if (id(p.ScenesID)) next.coin_scene_id=String(p.ScenesID);
    }
    if (r.module===TASK && r.method==='GetTaskModules' && id(p.actID)) {
      next.task_act_id=String(p.actID);
      if (Array.isArray(p.taskModuleIDs) && p.taskModuleIDs.length===1 && id(p.taskModuleIDs[0])) next.timer_module_id=String(p.taskModuleIDs[0]);
    }
  }));
  if (JSON.stringify(clean(next))===JSON.stringify(old)) return;
  save(next);
  lines.push('凭据已获取并保存；尚未验证鉴权。可关闭捕获。');
}
function rpc(res,key,field,allow) {
  const r=obj(res)&&obj(res[key])?res[key]:{};
  const data=obj(r.data)?r.data:{};
  const code=v=>typeof v==='number'&&Number.isSafeInteger(v)&&Math.abs(v)<=1000000000?String(v):'missing';
  if (!obj(res) || res.code!==0 || r.code!==0 || !obj(r.data) || field && !(allow || [0]).includes(data[field])) {
    lines.push('响应码 outer='+code(res&&res.code)+' RPC='+code(r.code)+(field?' '+field+'='+code(data[field]):''));
    throw new Error('响应校验失败');
  }
  return data;
}
function budget(reserve) { return !stopped && calls<40 && Date.now()-started < 90000-(reserve||0); }
function post(url,body,headers) {
  if (!budget(8500)) { stopped=true; return Promise.reject(new Error('执行预算已到')); }
  calls++;
  return new Promise((resolve,reject)=>{
    let ended=false;
    const done=(err,response,data)=>{
      if (ended) return; ended=true; if (typeof clearTimeout==='function') clearTimeout(timer);
      if (err || !response || Number(response.status||response.statusCode)<200 || Number(response.status||response.statusCode)>=300 || !Number.isFinite(Number(response.status||response.statusCode))) return reject(new Error('HTTP请求失败'));
      try { const r=typeof data==='string'?JSON.parse(data):data; if (!obj(r)) throw 0; resolve(r); } catch (_) { reject(new Error('JSON响应无效')); }
    };
    const timer=setTimeout(()=>done(true),8000);
    try { $httpClient.post({url,body,timeout:8,headers:Object.assign({'Content-Type':'application/json',Accept:'application/json','User-Agent':'Mozilla/5.0 (iPhone) MicroMessenger/8.0 miniProgram'},headers||{})},done); }
    catch (_) { done(true); }
  });
}
function comm(s) { return {uin:Number(s.uin),authst:s.authst,mina:1,appid:'wxada7aab80ba27074',ct:29,cv:0,format:'json'}; }
function appcomm(s,query) { return {g_tk:hash33(s.authst),uin:Number(s.uin),format:'json',inCharset:'utf-8',outCharset:'utf-8',notice:0,platform:'h5',needNewCode:1,ct:query?1:23,cv:query?200605:0,mesh_devops:query?'DevopsCoinCenter3':'DevopsBase'}; }
function mini(s,module,method,param,key) { const b={comm:comm(s)}; b[key||'req_0']={module,method,param}; return post(MINI,JSON.stringify(b)); }
function app(s,module,method,param,query) {
  const body=JSON.stringify({comm:appcomm(s,query),req_0:{module,method,param}});
  return post(APP+'?_webcgikey='+encodeURIComponent(method)+'&_='+Date.now()+'&sign='+zzc(body),body,{'Content-Type':'application/x-www-form-urlencoded',Cookie:'uin=o'+s.uin+'; qm_keyst='+s.authst});
}
async function refresh(s) {
  if (!s.refresh_key || !/^[12]$/.test(s.login_type||'')) { lines.push('续期跳过：缺少续期材料或真实登录类型。'); return; }
  const body={comm:{ct:24,cv:0,format:'json',tmeAppID:'qqmusic',tmeLoginType:s.login_type,uin:Number(s.uin),authst:s.authst},req1:{module:'music.login.LoginServer',method:'Login',param:{str_musicid:s.uin,musicid:Number(s.uin),musickey:s.authst,refresh_key:s.refresh_key,loginMode:2}}};
  const d=rpc(await post(MINI,JSON.stringify(body)),'req1');
  // Login has no established mandatory retCode; token is its required result.
  ['retCode','RetCode','Ret','code'].forEach(k=> { if (k in d && d[k]!==0) throw new Error('续期业务失败'); });
  if (!text(d.musickey)) throw new Error('续期缺少结果');
  const returned=[d.uin,d.musicid,d.str_musicid].filter(v=>v!==undefined);
  if (returned.some(v=>uin(v)!==s.uin)) throw new Error('续期身份冲突');
  const current=clean(read());
  if (current.uin!==s.uin || current.authst!==s.authst || (current.login_type||'')!==(s.login_type||'')) throw new Error('运行材料已变化');
  const next=Object.assign({},s,{authst:d.musickey});
  if (d.refresh_key!==undefined) { if (!text(d.refresh_key)) throw new Error('续期结果无效'); next.refresh_key=d.refresh_key; }
  save(next); Object.assign(s,next); lines.push('续期已完成；各业务仍独立验证。');
}
async function green(s,check) {
  const d=rpc(await mini(s,'music.lvz.MuFest13TaskSvr','EveryDaySignLvzScore',{Uin:s.uin,Cmd:check?'qry':'get'}),'req_0','Ret',[0,20019]);
  if (check) { lines.push(d.Ret===20019?'绿钻查询：服务端返回今日已领。':'绿钻查询完成；未执行领取。'); return; }
  if (d.Ret===20019) lines.push('绿钻：今日已领。');
  else { const n=amount(d.Info&&d.Info.Score); lines.push('绿钻：领取成功'+(n===null?'；未返回本次数量。':'，本次成长值 +'+n+'。')); }
}
async function coinState(s) {
  const a=s.coin_act_id||'Z25hHGi', scene=s.coin_scene_id||'2';
  const r=await post(MINI,JSON.stringify({comm:comm(s),req_0:{module:SIGN,method:'GetSignInSummary',param:{ActID:a}},req_1:{module:SIGN,method:'GetSignInTaskList',param:{ActID:a,ScenesID:scene}}}));
  const d=rpc(r,'req_0','retCode'), t=rpc(r,'req_1','retCode');
  const states=[d.Info,t.Info].filter(obj).filter(i=>Object.prototype.hasOwnProperty.call(i,'IsSignIn')).map(i=>bool(i.IsSignIn));
  if (!states.length || states.includes(null) || states.some(v=>v!==states[0])) throw new Error('签到状态不明确');
  const raw=t.TaskListInfo&&t.TaskListInfo.TaskList&&t.TaskListInfo.TaskList.ContinueTaskList;
  if (!Array.isArray(raw) && !obj(raw)) throw new Error('签到任务缺失');
  return {signed:states[0],tasks:list(raw),act:a,scene};
}
function coinsIn(t,signReward) {
  if (!t || !Array.isArray(t.PrizeList) || !t.PrizeList.length) return null;
  let n=0;
  for (const p of t.PrizeList) {
    const a=amount(p&&p.Value);
    const coin=p && (Number(p.Type)===12 || signReward && Number(p.Type)===8 && typeof p.Name==='string' && /^\s*\d+(?:\.\d+)?\s*金币\s*$/.test(p.Name) && Number(p.Name.match(/\d+(?:\.\d+)?/)[0])===a);
    if (!coin || a===null || a<=0) return null; n+=a;
  }
  return n;
}
const DENY=/广告|翻倍|倍领|双倍|兑换|消耗|花费|付费|支付|购买|充值|开通|续费|会员专享|抽奖|转盘|红包雨|关注|收藏|分享|邀请|拉新|ad\b|advert|double|exchange|consume|purchase|payment|lottery|follow|favorite/i;
function prohibited(t) {
  // Inspect all text fields and any explicit cost/ad requirement, including nested metadata.
  function scan(v,key) {
    if (v===null || v===undefined) return false;
    if (typeof v==='string' && DENY.test(v)) return true;
    if (/(cost|price|consume|needpay|ispaid|needad|isad|adrequired|adtype|adid|exchange)/i.test(key||'') && v!==false && v!==0 && v!=='0' && v!=='') return true;
    return obj(v) || Array.isArray(v) ? Object.keys(v).some(k=>scan(v[k],k)) : false;
  }
  return scan(t,'');
}
async function coins(s,check) {
  let st=await coinState(s);
  if (check) { lines.push('金币查询：'+(st.signed?'今日已签。':'今日未签。')); return; }
  if (!st.signed) {
    const d=rpc(await mini(s,SIGN,'SignIn',{ActID:st.act,ScenesID:st.scene}),'req_0','retCode');
    if (!d.Info || bool(d.Info.IsSignIn)!==true) throw new Error('签到响应状态不明确');
    st=await coinState(s); if (!st.signed) throw new Error('签到读回未确认');
    lines.push('金币：签到已读回确认。');
  } else lines.push('金币：今日已签。');
  const seen=new Set();
  for (const t of st.tasks) {
    if (!t || t.State!==2 || !id(t.ID) || coinsIn(t,true)===null || prohibited(t) || seen.has(String(t.ID)) || claims>=8 || !budget(17000)) continue;
    seen.add(String(t.ID)); claims++;
    const expected=coinsIn(t,true);
    lines.push('签到奖励预计 '+expected+' 金币；以领取响应和读回为准。');
    const d=rpc(await mini(s,SIGN,'AwardPrize',{ActID:st.act,TaskID:t.ID}),'req_0','retCode',[0,100004]);
    const after=await coinState(s);
    const found=after.tasks.find(x=>x&&String(x.ID)===String(t.ID));
    if (!after.signed || !found || found.State!==1) { lines.push('签到领奖：读回未确认，不计到账。'); continue; }
    const n=amount(d.awardValue);
    if (d.retCode===0 && n!==null && n>0) { confirmed+=n; lines.push('签到领奖：状态确认，本次确认 +'+n+' 金币。'); }
    else lines.push('签到奖励标注 '+expected+' 金币：领取状态已读回确认；本次到账数量未确认。');
  }
}
async function floorTasks(s,page) {
  const p=page||'18NtBy';
  const d=rpc(await app(s,'music.activeCenter.FloorManagerSvr','GetFloors',{Release:1,PageID:p,PersonalityMode:1,FloorIDs:p==='18NtBy'?[193]:[85]},true),'req_0','RetCode');
  if (!Array.isArray(d.Floors)) throw new Error('任务列表缺失');
  const out=[];
  d.Floors.forEach(f=>list(f&&f.ItemList).forEach(item=>{
    let conf=item&&item.ResourceConf;
    if (typeof conf==='string') { try { conf=JSON.parse(conf); } catch (_) { return; } }
    if (!obj(conf) || !id(conf.ActID)) return;
    list(conf.ActTaskModule&&conf.ActTaskModule.TaskList).forEach(t=>{ if(obj(t)) out.push(Object.assign({},t,{_actID:String(conf.ActID),_page:p})); });
  }));
  return out;
}
async function treasureTasks(s) {
  const act=s.task_act_id||'Z1NRf2o', module=s.timer_module_id||'ZGp4ja';
  const d=rpc(await app(s,TASK,'GetTaskModules',{actID:act,taskModuleIDs:[module]},false),'req_0','retCode');
  if (!obj(d.taskModules) && !Array.isArray(d.taskModules)) throw new Error('宝箱列表缺失');
  const out=[];
  list(d.taskModules).forEach(m=>list(m&&m.TaskList).forEach(t=>{ if(obj(t)) out.push(Object.assign({},t,{_actID:act,_treasure:true})); }));
  return out;
}
function freeTask(t) {
  if (!t || t.State!==2 || !id(t.ID) || !id(t._actID) || coinsIn(t)===null || prohibited(t)) return false;
  // A conservative name allowlist; unknown tasks are left to the official app.
  const name=typeof t.Name==='string'?t.Name.trim():'';
  if (t._treasure) return opts.Treasure && /^(?:免费)?(?:定时)?(?:金币)?宝箱(?:领金币)?$/.test(name);
  if (/宝箱/.test(name) && !opts.Treasure) return false;
  return /^(?:免费)?(?:浏览|听歌|听音乐|听书|听有声书|每日登录|登录|每日签到|签到|定时领金币)(?:.{0,24})$/.test(name) || opts.Treasure && /^(?:免费)?(?:定时)?(?:金币)?宝箱$/.test(name);
}
async function tasks(s,check,treasureOnly) {
  let ts=[];
  if (!treasureOnly) { ts=await floorTasks(s); if (!ts.length) ts=await floorTasks(s,'songpopup'); }
  if (opts.Treasure) ts=ts.concat(await treasureTasks(s));
  const ready=ts.filter(freeTask), seen=new Set();
  if (check) { lines.push('免费任务查询：可安全领取 '+ready.length+' 项；未执行领取。'); return; }
  let done=0;
  for (const t of ready) {
    const key=t._actID+':'+t.ID;
    if (seen.has(key) || claims>=8 || !budget(17000)) continue;
    seen.add(key); claims++;
    try {
      const d=rpc(await app(s,TASK,'AwardTaskPrize',{actID:t._actID,TaskID:t.ID},false),'req_0','retCode');
      const after=t._treasure?await treasureTasks(s):await floorTasks(s,t._page);
      const found=after.find(x=>x._actID===t._actID && String(x.ID)===String(t.ID));
      // Live evidence: timed tasks transition 2 -> 1; other daily tasks may use 3.
      // Do not persist a permanent completion flag for timed tasks.
      const returned=d.taskStatusInfo;
      const responseConflict=obj(returned) && (returned.ID!==undefined && String(returned.ID)!==String(t.ID) || returned.State!==undefined && ![1,3].includes(returned.State));
      if (!found || ![1,3].includes(found.State) || responseConflict) { lines.push('免费任务领奖：读回未确认，不计到账。'); continue; }
      done++;
      const n=amount(d.awardValue);
      if (n!==null && n>0) confirmed+=n;
      else lines.push('免费任务：领取状态确认，到账数量未确认。');
    } catch (_) { lines.push('免费任务：请求或状态校验失败，不计到账。'); }
  }
  lines.push('免费任务：本次读回确认 '+done+' 项。');
}
function hash33(s) { let h=5381; for(let i=0;i<s.length;i++) h=(h+(h<<5)+s.charCodeAt(i))|0; return h&0x7fffffff; }
function utf8(s) {
  const out=[];
  for(let i=0;i<s.length;i++) {
    let c=s.charCodeAt(i);
    if(c>=0xd800 && c<=0xdbff) { const low=s.charCodeAt(i+1); if(low>=0xdc00 && low<=0xdfff) { c=0x10000+((c-0xd800)<<10)+(low-0xdc00); i++; } else c=0xfffd; }
    else if(c>=0xdc00 && c<=0xdfff) c=0xfffd;
    if(c<128) out.push(c);
    else if(c<2048) out.push(192|(c>>6),128|(c&63));
    else if(c<65536) out.push(224|(c>>12),128|((c>>6)&63),128|(c&63));
    else out.push(240|(c>>18),128|((c>>12)&63),128|((c>>6)&63),128|(c&63));
  } return out;
}
function sha1(s) {
  const bytes=utf8(s), size=bytes.length, words=[];
  bytes.forEach((b,i)=>{words[i>>2]=(words[i>>2]||0)|(b<<(24-(i%4)*8));});
  words[size>>2]=(words[size>>2]||0)|(0x80<<(24-(size%4)*8));
  const end=(((size+8)>>6)+1)*16; words[end-2]=Math.floor(size/0x20000000); words[end-1]=(size*8)|0;
  const h=[0x67452301,0xefcdab89,0x98badcfe,0x10325476,0xc3d2e1f0], w=[];
  const rol=(n,b)=>(n<<b)|(n>>>(32-b));
  for(let o=0;o<end;o+=16) {
    for(let i=0;i<80;i++) w[i]=i<16?(words[o+i]||0):rol(w[i-3]^w[i-8]^w[i-14]^w[i-16],1);
    let a=h[0],b=h[1],c=h[2],d=h[3],e=h[4];
    for(let i=0;i<80;i++) {
      const f=i<20?(b&c)|(~b&d):i<40?b^c^d:i<60?(b&c)|(b&d)|(c&d):b^c^d;
      const k=i<20?0x5a827999:i<40?0x6ed9eba1:i<60?0x8f1bbcdc:0xca62c1d6;
      const tmp=(rol(a,5)+f+e+k+w[i])|0; e=d;d=c;c=rol(b,30);b=a;a=tmp;
    }
    [a,b,c,d,e].forEach((v,i)=>h[i]=(h[i]+v)|0);
  }
  return h.map(v=>('00000000'+(v>>>0).toString(16)).slice(-8)).join('');
}
function base64(bytes) {
  const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; let out='';
  for(let i=0;i<bytes.length;i+=3) { const n=(bytes[i]<<16)|((bytes[i+1]||0)<<8)|(bytes[i+2]||0);
    out+=chars[(n>>>18)&63]+chars[(n>>>12)&63]+(i+1<bytes.length?chars[(n>>>6)&63]:'=')+(i+2<bytes.length?chars[n&63]:'=');
  } return out;
}
function zzc(body) {
  const h=sha1(body).toUpperCase(), xor=[89,39,179,150,218,82,58,252,177,52,186,123,120,64,242,133,143,161,121,179];
  const middle=base64(xor.map((v,i)=>v^parseInt(h.slice(i*2,i*2+2),16))).replace(/[\\/+=]/g,'');
  return ('zzc'+[23,14,6,36,16,7,19].map(i=>h[i]).join('')+middle+[16,1,32,12,19,27,8,5].map(i=>h[i]).join('')).toLowerCase();
}
async function stage(label,fn) { try { await fn(); } catch (_) { lines.push(label+'：请求或响应校验失败；结果未确认。'); } }
async function main() {
  const declared=typeof $script!=='undefined' && $script ? String($script.type||'').toLowerCase():'';
  const trigger=typeof $trigger==='undefined'?'':String($trigger).toLowerCase();
  const type=['editor','http-api'].includes(trigger)?trigger:declared;
  if (type==='http-response' || typeof $response!=='undefined') return;
  if (type==='http-request') { if (opts.Capture && typeof $request!=='undefined') capture(); return; }
  if (!['','cron','generic','editor','http-api'].includes(type)) return;
  if (!['run','check'].includes(opts.Action)) { lines.push('参数无效：Action 仅支持 run 或 check。'); return; }
  const s=clean(read());
  if (!s.uin || !text(s.authst)) { lines.push('缺少已保存的凭据，请开启捕获并访问官方签到页面。'); return; }
  const check=opts.Action==='check';
  if (!check && opts.Refresh) await stage('续期',()=>refresh(s));
  if (opts.Green) await stage('绿钻',()=>green(s,check));
  if (opts.Coins) await stage('金币中心',()=>coins(s,check));
  if (opts.Tasks || opts.Treasure) await stage('免费任务',()=>tasks(s,check,!opts.Tasks));
  if (!check) lines.push('本次响应且读回确认金币：'+confirmed+'；未提供数量的奖励不计入。');
  lines.push('金币总余额：暂无经验证的查询接口。');
  if (stopped || Date.now()-started>=73000) lines.push('执行接近预算，剩余项目留待下次查询。');
}
main().catch(()=>{lines.push('处理失败，未确认结果；请检查配置或重新捕获。');}).then(finish);
})();
