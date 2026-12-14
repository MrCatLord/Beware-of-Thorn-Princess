/**
 * BilibiliCheckin.js
 * B站每日任务整合版
 * 功能：
 * 1. 自动获取Cookie
 * 2. 登录状态检查
 * 3. 每日任务状态检查
 * 4. 自动获取热门视频
 * 5. 自动分享热门视频
 * 6. 自动投币热门视频（0-5）
 * 7. 直播签到
 * 8. 银瓜子兑换状态检查
 */


// ================= 配置 =================
// 模块里用 #!arguments 改（CaptureCookie / CoinCount / Notify / LiveSign / Silver2Coin / VipTasks / CronTime）。
// 编辑器里运行没有模块参数时，用这里的默认值；想临时指定 Cookie 也填这里。
var CONFIG = {
cookie: "", // 兜底 Cookie，一般留空（优先读抓取存下的）；编辑器里读不到存储时才粘到这里
coin: 5, // 无模块参数时的投币数量 0-5
capture: true, // 无模块参数时的抓取开关
notify: true, // 无模块参数时是否通知
liveSign: true, // 直播签到
silver: true, // 银瓜子转硬币
vip: true // 大会员任务（额外经验 + 大积分三日签到）
};
// =======================================

var STORE_KEY = "bili_cookie";
var AK_KEY = "bili_access_key";
var DONE_KEY = "bili_verified_done_day";
var APPKEY = "27eb53fc9058f8c3";
var APPSEC = "c2ed53a74eeefe3cf99fbd01d8c9c375";
var UA_WEB = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

// 只在内存中判断触发方式，不打印请求或参数。
var TRIGGER = (typeof $trigger !== "undefined" && $trigger) ? String($trigger) : "";
var SCRIPT_TYPE = (typeof $script !== "undefined" && $script && $script.type) ? String($script.type) : "";
var REQ_URL = (typeof $request !== "undefined" && $request && $request.url) ? String($request.url) : "";

// ---------- 基础工具 ----------
var _done = false;
function done(ret) {
if (_done) return;
_done = true;
if (typeof ret === "undefined") $done(); else $done(ret);
}
function storeRead() { try { return $persistentStore.read(STORE_KEY); } catch (e) {  return null; } }
function storeWrite(v) { try { return $persistentStore.write(v, STORE_KEY); } catch (e) {  return false; } }
function biliDayKey() { return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); }
function akRead() { try { return $persistentStore.read(AK_KEY); } catch (e) { return null; } }
function akWrite(v) { try { return $persistentStore.write(v, AK_KEY); } catch (e) { return false; } }
// 通知仅用于签到。脚本不输出控制台日志，不把接口文案或异常写入通知。
var runningCheckin = false;
function taskState(value) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
}
function apiOK(response) {
  return !!response && response.code !== null && typeof response.code !== 'undefined' && String(response.code) === '0';
}
function taskMark(value) {
  var state = taskState(value);
  return state === null ? '?' : (state ? '✓' : '✗');
}
function dailyCoinCount(exp) {
  // 每 10 点当日投币经验折算 1 枚，最多显示 5 枚。缺失值不能当作 0。
  if (typeof exp === 'string' && /^\d+$/.test(exp)) exp = Number(exp);
  if (typeof exp !== 'number' || !isFinite(exp) || exp < 0) return '?';
  return Math.min(5, Math.floor(exp / 10));
}
function rememberReward(S, reward) {
  if (!S || !reward || typeof reward !== 'object') return;
  var watch = taskState(reward.watch), share = taskState(reward.share), login = taskState(reward.login);
  var coins = dailyCoinCount(reward.coins);
  if (login !== null) S.login = login;
  if (watch !== null) S.watch = watch;
  if (share !== null) S.share = share;
  // 当日经验只会上升，避免较旧的最终回查覆盖已确认的投币成功。
  if (coins !== '?' && (S.coinCount === null || coins > S.coinCount)) S.coinCount = coins;
}
function verifiedWatch(S) {
  if (S.watch === true && S.historyStatus === true) return true;
  if (S.watch === false) return false;
  return null;
}
function report(state, reward, partial, lookupFailed) {
  if (_done || !runningCheckin || !CFG.notify) return;
  var title = 'B站签到', message = '签到异常';
  if (state === 'summary') {
    var r = reward || {};
    var watch = taskMark(r.watch), share = taskMark(r.share);
    var coins = dailyCoinCount(r.coins);
    message = '观看' + watch + '  分享' + share + '  投币' + coins + '/5';
    var expectedCoins = typeof r.coinExpected === 'number' ? r.coinExpected : null;
    if (typeof r.coinAccepted === 'number' && r.coinAccepted > 0 &&
        (coins === '?' || (expectedCoins !== null && coins < expectedCoins)))
      message += '（本次接口接受' + r.coinAccepted + '次，进度未确认）';
    if (CFG.coin === 0) title += ' · 投币任务关闭';
    if (r.todayDone) title += ' · 今日已完成';
    if (lookupFailed) title += ' · 回查失败';
    else if (watch === '?' || share === '?' || coins === '?') title += ' · 状态未确认';
    else if (watch === '✗' || share === '✗' || coins < CFG.coin || taskMark(r.login) === '✗') title += ' · 部分未完成';
    else if (partial) title += ' · 部分任务未确认';
  } else if (state === 'not_started') {
    title += ' · 任务未启动';
    message = '进度查询失败：' + rewardFailure(reward) + '；任务未执行，未自动投币';
  } else if (state === 'login') message = '未签到，请重新登录';
  else if (state === 'network') message = '签到状态未确认';
  try { $notification.post(title, '', message); } catch (ignored) {}
}
function cookieVal(cookie, name) {
var m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
return m ? decodeURIComponent(m[1]) : "";
}
function boolVal(v, dft) {
  if (v === undefined || v === "") return dft;
  var normalized = String(v).toLowerCase();
  return normalized !== "false" && normalized !== "0" && normalized !== "no";
}

// ---------- 参数合并：CONFIG 默认值 < 模块 $argument ----------
function buildCfg() {
var cfg = { cookie: CONFIG.cookie, coin: CONFIG.coin, capture: CONFIG.capture, notify: CONFIG.notify, liveSign: CONFIG.liveSign, silver: CONFIG.silver, vip: CONFIG.vip };
function apply(k, v) {
if (k === "CoinCount" && v !== "") cfg.coin = parseInt(v, 10);
if (k === "CaptureCookie") cfg.capture = boolVal(v, cfg.capture);
if (k === "Notify") cfg.notify = boolVal(v, cfg.notify);
if (k === "LiveSign") cfg.liveSign = boolVal(v, cfg.liveSign);
if (k === "Silver2Coin") cfg.silver = boolVal(v, cfg.silver);
if (k === "VipTasks") cfg.vip = boolVal(v, cfg.vip);
}
if (typeof $argument !== "undefined" && $argument) {
var raw = String($argument), parsed = null;
try { parsed = JSON.parse(raw); } catch (e) {}
if (parsed && typeof parsed === "object") {
["CoinCount", "CaptureCookie", "Notify", "LiveSign", "Silver2Coin", "VipTasks"].forEach(function (k) { if (parsed[k] !== undefined) apply(k, parsed[k]); });
if (parsed.ManualCookie) cfg.cookie = String(parsed.ManualCookie);
} else {
// k=v&k=v 形式；ManualCookie 约定放在最后整体提取，避免 Cookie 里的 ;=& 打乱解析
var idx = raw.indexOf("ManualCookie=");
var rest = raw;
if (idx >= 0) { cfg.cookie = raw.slice(idx + "ManualCookie=".length); rest = raw.slice(0, idx).replace(/&$/, ""); }
rest.split("&").forEach(function (kv) {
var i = kv.indexOf("=");
if (i <= 0) return;
apply(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
});
}
}
if (isNaN(cfg.coin)) cfg.coin = 5;
cfg.coin = Math.max(0, Math.min(5, cfg.coin));
return cfg;
}
var CFG = buildCfg();
var IS_MANUAL_EVAL = (TRIGGER === "editor" || TRIGGER === "http-api");
// 手动运行同样遵守 Notify 开关。

// ---------- MD5（纯 JS，WBI / App 签名用；已用 RFC 1321 标准向量校验通过） ----------
function safeAdd(x, y) { var l = (x & 0xffff) + (y & 0xffff); var m = (x >> 16) + (y >> 16) + (l >> 16); return (m << 16) | (l & 0xffff); }
function rotL(n, c) { return (n << c) | (n >>> (32 - c)); }
function cmn(q, a, b, x, s, t) { a = safeAdd(a, safeAdd(safeAdd(q, x), t)); return safeAdd(rotL(a, s), b); }
function ff(a, b, c, d, x, s, t) { return cmn((b & c) | (~b & d), a, b, x, s, t); }
function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & ~d), a, b, x, s, t); }
function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | ~d), a, b, x, s, t); }
function md5cycle(x, k) {
var a = x[0], b = x[1], c = x[2], d = x[3];
a = ff(a, b, c, d, k[0], 7, -680876936); d = ff(d, a, b, c, k[1], 12, -389564586); c = ff(c, d, a, b, k[2], 17, 606105819); b = ff(b, c, d, a, k[3], 22, -1044525330);
a = ff(a, b, c, d, k[4], 7, -176418897); d = ff(d, a, b, c, k[5], 12, 1200080426); c = ff(c, d, a, b, k[6], 17, -1473231341); b = ff(b, c, d, a, k[7], 22, -45705983);
a = ff(a, b, c, d, k[8], 7, 1770035416); d = ff(d, a, b, c, k[9], 12, -1958414417); c = ff(c, d, a, b, k[10], 17, -42063); b = ff(b, c, d, a, k[11], 22, -1990404162);
a = ff(a, b, c, d, k[12], 7, 1804603682); d = ff(d, a, b, c, k[13], 12, -40341101); c = ff(c, d, a, b, k[14], 17, -1502002290); b = ff(b, c, d, a, k[15], 22, 1236535329);
a = gg(a, b, c, d, k[1], 5, -165796510); d = gg(d, a, b, c, k[6], 9, -1069501632); c = gg(c, d, a, b, k[11], 14, 643717713); b = gg(b, c, d, a, k[0], 20, -373897302);
a = gg(a, b, c, d, k[5], 5, -701558691); d = gg(d, a, b, c, k[10], 9, 38016083); c = gg(c, d, a, b, k[15], 14, -660478335); b = gg(b, c, d, a, k[4], 20, -405537848);
a = gg(a, b, c, d, k[9], 5, 568446438); d = gg(d, a, b, c, k[14], 9, -1019803690); c = gg(c, d, a, b, k[3], 14, -187363961); b = gg(b, c, d, a, k[8], 20, 1163531501);
a = gg(a, b, c, d, k[13], 5, -1444681467); d = gg(d, a, b, c, k[2], 9, -51403784); c = gg(c, d, a, b, k[7], 14, 1735328473); b = gg(b, c, d, a, k[12], 20, -1926607734);
a = hh(a, b, c, d, k[5], 4, -378558); d = hh(d, a, b, c, k[8], 11, -2022574463); c = hh(c, d, a, b, k[11], 16, 1839030562); b = hh(b, c, d, a, k[14], 23, -35309556);
a = hh(a, b, c, d, k[1], 4, -1530992060); d = hh(d, a, b, c, k[4], 11, 1272893353); c = hh(c, d, a, b, k[7], 16, -155497632); b = hh(b, c, d, a, k[10], 23, -1094730640);
a = hh(a, b, c, d, k[13], 4, 681279174); d = hh(d, a, b, c, k[0], 11, -358537222); c = hh(c, d, a, b, k[3], 16, -722521979); b = hh(b, c, d, a, k[6], 23, 76029189);
a = hh(a, b, c, d, k[9], 4, -640364487); d = hh(d, a, b, c, k[12], 11, -421815835); c = hh(c, d, a, b, k[15], 16, 530742520); b = hh(b, c, d, a, k[2], 23, -995338651);
a = ii(a, b, c, d, k[0], 6, -198630844); d = ii(d, a, b, c, k[7], 10, 1126891415); c = ii(c, d, a, b, k[14], 15, -1416354905); b = ii(b, c, d, a, k[5], 21, -57434055);
a = ii(a, b, c, d, k[12], 6, 1700485571); d = ii(d, a, b, c, k[3], 10, -1894986606); c = ii(c, d, a, b, k[10], 15, -1051523); b = ii(b, c, d, a, k[1], 21, -2054922799);
a = ii(a, b, c, d, k[8], 6, 1873313359); d = ii(d, a, b, c, k[15], 10, -30611744); c = ii(c, d, a, b, k[6], 15, -1560198380); b = ii(b, c, d, a, k[13], 21, 1309151649);
a = ii(a, b, c, d, k[4], 6, -145523070); d = ii(d, a, b, c, k[11], 10, -1120210379); c = ii(c, d, a, b, k[2], 15, 718787259); b = ii(b, c, d, a, k[9], 21, -343485551);
x[0] = safeAdd(a, x[0]); x[1] = safeAdd(b, x[1]); x[2] = safeAdd(c, x[2]); x[3] = safeAdd(d, x[3]);
}
function md5hex(s) {
s = unescape(encodeURIComponent(String(s)));
var state = [1732584193, -271733879, -1732584194, 271733878];
var n = s.length, total = (((n + 8) >> 6) + 1) * 16, words = [], i, j;
for (i = 0; i < total; i++) words.push(0);
for (j = 0; j < n; j++) words[j >> 2] |= s.charCodeAt(j) << ((j % 4) << 3);
words[n >> 2] |= 0x80 << ((n % 4) << 3);
words[total - 2] = n * 8;
for (i = 0; i < total; i += 16) md5cycle(state, words.slice(i, i + 16));
var out = "";
for (i = 0; i < 4; i++) for (j = 0; j < 4; j++)
out += ("0" + ((state[i] >> (j * 8 + 4)) & 0xf).toString(16)).slice(-1) + ("0" + ((state[i] >> (j * 8)) & 0xf).toString(16)).slice(-1);
return out;
}

// ---------- WBI 签名（排行榜接口强制校验，不签返回 -352） ----------
var MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
function keyFromUrl(u) { var m = String(u || "").match(/\/([a-z0-9]+)\.png/); return m ? m[1] : ""; }
function wbiSign(params, imgKey, subKey) {
var raw = String(imgKey || "") + String(subKey || "");
var mixin = MIXIN_TAB.map(function (i) { return raw.charAt(i); }).join("").slice(0, 32);
var p = {}; for (var k in params) p[k] = params[k];
p.wts = Math.floor(Date.now() / 1000);
var query = Object.keys(p).sort().map(function (k2) {
return encodeURIComponent(k2) + "=" + encodeURIComponent(String(p[k2]).replace(/[!'()*]/g, ""));
}).join("&");
return query + "&w_rid=" + md5hex(query + mixin);
}

// ---------- App 签名（参考脚本 generateSign：参数按 key 排序拼串 + appsec 做 md5） ----------
function appSignBody(params) {
var query = Object.keys(params).sort().map(function (k) { return k + "=" + params[k]; }).join("&");
return query + "&sign=" + md5hex(query + APPSEC);
}

// 请求回调最多处理一次；只保留固定错误类别和数值状态码，不保存请求或响应原文。
function req(opt, cb) {
  var settled = false;
  function receive(err, resp, data) {
    if (settled || _done) return;
    settled = true;
    var parsed = null, decoded = null;
    var status = resp && Number(resp.status || resp.statusCode);
    var meta = { kind: 'network', http: 0, code: null, timeout: false };
    if (status >= 100 && status <= 599 && Math.floor(status) === status) meta.http = status;
    if (!err) {
      try { decoded = typeof data === 'string' ? JSON.parse(data) : data; } catch (ignored) {}
      var rawCode = decoded && decoded.code;
      if ((typeof rawCode === 'number' || typeof rawCode === 'string') && /^-?\d{1,6}$/.test(String(rawCode))) meta.code = Number(rawCode);
      if (status && (status < 200 || status >= 300)) meta.kind = 'http';
      else if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) meta.kind = 'json';
      else { parsed = decoded; meta.kind = apiOK(parsed) ? 'ok' : 'api'; }
    } else {
      try { meta.timeout = /timeout|timed out|超时/i.test(String(err)); } catch (ignored) {}
    }
    try { cb(parsed, meta); }
    catch (ignored) { report('error'); done(); }
  }
  try {
    var method = (opt.method || 'GET').toLowerCase();
    $httpClient[method]({url: opt.url, headers: opt.headers, body: opt.body, timeout: 15}, receive);
  } catch (ignored) { receive(true); }
}

// 每日进度必须完整可识别；未知投币进度不能按零处理。
function validReward(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  var coins = data.coins;
  if (typeof coins === 'string' && /^\d+$/.test(coins)) coins = Number(coins);
  return taskState(data.login) !== null && taskState(data.watch) !== null &&
    taskState(data.share) !== null && typeof coins === 'number' && isFinite(coins) &&
    coins >= 0 && coins <= 50 && coins % 10 === 0;
}
function rewardFailure(meta) {
  meta = meta || {};
  if (meta.code === -101) return '登录凭据已失效';
  if (meta.kind === 'network') return meta.timeout ? '请求超时' : '网络请求失败';
  if (meta.kind === 'http') return 'HTTP ' + meta.http;
  if (meta.kind === 'json') return '返回内容不是有效JSON';
  if (meta.kind === 'schema') return '进度字段缺失或格式变化';
  if (meta.kind === 'api' && typeof meta.code === 'number') return '接口错误码 ' + meta.code;
  return '接口返回异常';
}
function queryReward(headers, cb) {
  var attempts = 0;
  function attempt() {
    attempts++;
    req({ url: 'https://api.bilibili.com/x/member/web/exp/reward', headers: headers }, function (reward, meta) {
      meta = meta || { kind: 'api', http: 0, code: null };
      if (apiOK(reward) && validReward(reward.data)) return cb(reward, meta);
      if (apiOK(reward)) meta.kind = 'schema';
      var transient = meta.kind === 'network' || meta.kind === 'json' ||
        (meta.kind === 'http' && (meta.http === 408 || meta.http >= 500));
      if (attempts < 2 && transient) {
        if (typeof setTimeout === 'function') return setTimeout(attempt, 1000);
        return attempt();
      }
      cb(null, meta);
    });
  }
  attempt();
}

// ================= 抓取模式 =================
function captureMode() {
if (!CFG.capture) return done({});
// 顺带抓 access_key（App 分享/大会员任务要用）：只出现在 App 接口的请求 URL 里
var akm = REQ_URL.match(/[?&]access_key=([^&]+)/);
if (akm && akm[1]) {
var ak = decodeURIComponent(akm[1]);
if (akRead() !== ak) { akWrite(ak);  }
}
var h = (typeof $request !== "undefined" && $request && $request.headers) || {};
var ck = h["Cookie"] || h["cookie"] || "";
if (ck && ck.indexOf("SESSDATA") >= 0) {
var stored = storeRead() || "";
var idNew = cookieVal(ck, "DedeUserID") + "|" + cookieVal(ck, "SESSDATA") + "|" + cookieVal(ck, "bili_jct");
var idOld = cookieVal(stored, "DedeUserID") + "|" + cookieVal(stored, "SESSDATA") + "|" + cookieVal(stored, "bili_jct");
if (stored === ck) return done({});
if (idNew === idOld) {
// 身份三字段没变，只是 b_lsid/_uuid 等次要字段轮换：静默更新为最新整串，绝不通知
storeWrite(ck);
} else {
// 身份真变了（新登录/会话刷新）：保存并通知，但 5 分钟内最多通知一条，防连环刷屏
if (!storeWrite(ck)) { report("storage"); return done({}); }
var lastTs = 0;
try { lastTs = parseInt($persistentStore.read("bili_capture_notify_ts") || "0", 10) || 0; } catch (e) {}
if (Date.now() - lastTs > 300000) {
try { $persistentStore.write(String(Date.now()), "bili_capture_notify_ts"); } catch (e) {}
report(ck.indexOf("bili_jct") >= 0 ? "updated" : "login");
}
}
}
done({});
}

// ================= 签到模式 =================
function taskMode() {
runningCheckin = true;

var cookie = String(CFG.cookie || "").trim() || storeRead() || "";
if (String(CFG.cookie || "").trim()) storeWrite(String(CFG.cookie).trim());
if (!cookie) {
report("login");
return done();
}
var csrf = cookieVal(cookie, "bili_jct");
if (!csrf) { report("login"); return done(); }

var headers = { Cookie: cookie, Referer: "https://www.bilibili.com/", "User-Agent": UA_WEB };
var form = {}; for (var fk in headers) form[fk] = headers[fk];
form["Content-Type"] = "application/x-www-form-urlencoded";
form["Origin"] = "https://www.bilibili.com"; // 写操作接口查 Origin/Referer，缺了容易 -403 访问权限不足

var S = { partial: false, candidates: [], primary: null, already: 0, coinCount: null, coinAccepted: 0, shareAccepted: 0, login: null, watch: null, share: null, historyStatus: null, r: {}, accessKey: akRead() || "" };

// 1) nav：确认登录（访问即完成每日登录经验）
req({ url: "https://api.bilibili.com/x/web-interface/nav", headers: headers }, function (nav) {
var navLogin = nav && nav.data ? taskState(nav.data.isLogin) : null;
if (navLogin !== true) {
report(nav && (Number(nav.code) === -101 || navLogin === false) ? "login" : "network");
return done();
}
S.mid = nav.data.mid;
S.vipStatus = nav.data.vipStatus; S.vipType = nav.data.vipType;
S.imgKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.img_url);
S.subKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.sub_url);

// 2) 今日经验进度：临时故障只重试一次；失败时不猜测已投币数。
queryReward(headers, function (reward, meta) {
if (!reward) { report('not_started', meta); return done(); }
S.r = reward.data;
rememberReward(S, S.r);
S.already = S.coinCount === null ? 0 : S.coinCount;
var today = biliDayKey(), savedDay = "";
try { savedDay = String($persistentStore.read(DONE_KEY) || ""); } catch (e) {}
var dailyComplete = S.login === true && S.watch === true && S.share === true &&
  S.coinCount !== null && S.already >= CFG.coin;
if (savedDay === today && dailyComplete) {
  S.historyStatus = true;
  report("summary", {
    login: S.login, watch: true, share: true, coins: S.coinCount * 10,
    coinAccepted: 0, coinExpected: S.coinCount, todayDone: true
  }, false, false);
  return done();
}
// 当天首次运行仍完成历史核验和未完成任务；成功后才写入今日标记。
fetchDynamic(headers, form, S, csrf);
});
});
}

// 3a) 优先取关注动态里的视频（参考脚本同源：dynamic_new type_list=8）
function fetchDynamic(headers, form, S, csrf) {
req({ url: "https://api.vc.bilibili.com/dynamic_svr/v1/dynamic_svr/dynamic_new?uid=" + S.mid + "&type_list=8&from=&platform=web", headers: headers }, function (dyn) {
var cards = (dyn && dyn.data && dyn.data.cards) || [];
var vids = [], seenVids = {};
for (var i = 0; i < cards.length; i++) {
try {
var it = cards[i], card = JSON.parse(it.card || "{}");
var key = String(it.desc && (it.desc.rid || it.desc.bvid) || "");
if (it.desc && it.desc.bvid && it.desc.rid && card.cid && key && !seenVids[key]) {
  seenVids[key] = true;
  vids.push({ aid: it.desc.rid, bvid: it.desc.bvid, cid: card.cid, short_link: card.short_link_v2 || "" });
}
} catch (e) {}
}
if (!vids.length) { S.candidates = []; return fetchList(headers, form, S, csrf); }
S.candidates = vids;
S.primary = vids[Math.floor(Math.random() * Math.min(10, vids.length))];
var needCoins = Math.max(0, CFG.coin - S.already);
if (vids.length < needCoins) return fetchList(headers, form, S, csrf);
runTasks(headers, form, S, csrf, S.primary, S.primary.cid);
});
}

// 3b) 回退：排行榜（WBI 签名，失败再回退未签名）
function fetchList(headers, form, S, csrf) {
var signed = (S.imgKey && S.subKey)
? "https://api.bilibili.com/x/web-interface/ranking/v2?" + wbiSign({ rid: 0, type: "all" }, S.imgKey, S.subKey)
: null;
var plain = "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all";
var use = function (url, isRetry) {
req({ url: url, headers: headers }, function (rank) {
if ((!apiOK(rank)) && !isRetry) {
return use(plain, true);
}
afterList(rank, headers, form, S, csrf);
});
};
use(signed || plain, signed ? false : true);
}

function afterList(rank, headers, form, S, csrf) {
var ranked = (apiOK(rank) && rank.data && rank.data.list) || [];
var combined = S.candidates ? S.candidates.slice() : [];
var seen = {};
for (var i = 0; i < combined.length; i++) seen[String(combined[i].aid || combined[i].bvid || "")] = true;
for (var j = 0; j < ranked.length; j++) {
  var key = String(ranked[j].aid || ranked[j].bvid || "");
  if (key && !seen[key]) { combined.push(ranked[j]); seen[key] = true; }
}
S.candidates = combined;
if (!S.candidates.length) { S.partial = true; return extraTasks(headers, form, S, csrf); }
var video = S.primary || S.candidates[Math.floor(Math.random() * Math.min(10, S.candidates.length))];
if (!video || !video.aid || !video.bvid) { S.partial = true; return extraTasks(headers, form, S, csrf); }
req({ url: "https://api.bilibili.com/x/player/pagelist?bvid=" + video.bvid, headers: headers }, function (pages) {
var cid = (pages && pages.data && pages.data[0]) ? pages.data[0].cid : video.cid;
if (!cid) { S.partial = true; return extraTasks(headers, form, S, csrf); }
runTasks(headers, form, S, csrf, video, cid);
});
}

// 历史列表是观看记录的最终依据；接口写入成功本身也不当作确认。
function reportAndVerifyHistory(headers, form, S, csrf, video, cid, next) {
var reportAt = Math.floor(Date.now() / 1000);
req({ url: "https://api.bilibili.com/x/v2/history/report", method: "POST", headers: form,
  body: "aid=" + video.aid + "&cid=" + cid + "&progress=30&csrf=" + csrf },
function (posted) {
  req({ url: "https://api.bilibili.com/x/web-interface/history/cursor?max=0&view_at=0&business=archive", headers: headers }, function (history) {
    var list = apiOK(history) && history.data && history.data.list;
    if (!list || typeof list.length !== "number") {
      S.historyStatus = null;
      S.partial = true;
      return next();
    }
    var aid = String(video.aid || ""), bvid = String(video.bvid || "");
    S.historyStatus = false;
    for (var i = 0; i < list.length; i++) {
      var row = list[i] || {}, item = row.history || {};
      var sameVideo = (aid && String(item.oid || row.aid || "") === aid) || (bvid && String(item.bvid || row.bvid || "") === bvid);
      var viewAt = Number(row.view_at || item.view_at || 0);
      if (sameVideo && viewAt >= reportAt - 300) { S.historyStatus = true; break; }
    }
    if (!S.historyStatus) S.partial = true;
    next();
  });
});
}

// 4) 观看记录 -> 分享 -> 投币
function runTasks(headers, form, S, csrf, video, cid) {
var doWatch = function (next) {
  var writeAndCheckHistory = function () { reportAndVerifyHistory(headers, form, S, csrf, video, cid, next); };
  if (S.watch === true) return writeAndCheckHistory();
  var startTs = Math.floor(Date.now() / 1000) - 30;
  req({ url: "https://api.bilibili.com/x/click-interface/web/heartbeat", method: "POST", headers: form,
    body: "aid=" + video.aid + "&bvid=" + video.bvid + "&cid=" + cid + "&mid=" + S.mid + "&csrf=" + csrf +
    "&played_time=30&realtime=30&start_ts=" + startTs + "&type=3&dt=2&play_type=1" },
  function (w) {
    if (apiOK(w)) S.watch = null;
    else S.partial = true;
    writeAndCheckHistory();
  });
};
doWatch(function () { doShare(headers, form, S, csrf, video, cid, function () { coinLoop(0, CFG.coin - S.already, headers, form, S, csrf); }); });
}

// 5) 分享：App 签名 /x/share/finish 优先（参考脚本的活接口），失败回退 web 链
function doShare(headers, form, S, csrf, video, cid, next) {
if (S.share === true) return next();
var webChain = function () { shareWebChain(form, S, csrf, video, next); };
if (!S.accessKey) {  return webChain(); }
var link = encodeURIComponent(String(video.short_link || ("https://www.bilibili.com/video/" + video.bvid + "/")).replace(/\\\//g, "/"));
var params = {
access_key: S.accessKey, actionKey: "appkey", appkey: APPKEY, build: "72700100",
c_locale: "zh-Hans_CN", device: "phone", disable_rcmd: "0", link: link, mobi_app: "iphone",
object_extra_fields: "%7B%7D", oid: String(video.aid), panel_type: "1", platform: "ios",
s_locale: "zh-Hans_CN", share_channel: "WEIXIN", share_id: "main.ugc-video-detail.0.0.pv",
share_origin: "vinfo_share", sid: String(cid || ""), spm_id: "main.ugc-video-detail.0.0",
statistics: "%7B%22appId%22%3A1%2C%22version%22%3A%228.44.0%22%2C%22abtest%22%3A%22%22%2C%22platform%22%3A1%7D",
success: "1", ts: String(Math.floor(Date.now() / 1000))
};
req({ url: "https://api.bilibili.com/x/share/finish", method: "POST",
headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA_WEB },
body: appSignBody(params) },
function (s) {
if (apiOK(s)) { S.share = null; S.shareAccepted++; return next(); }
if (!s) { S.share = null; S.partial = true; return next(); }
webChain();
});
}

// 5b) web 分享兜底链（v6）：换视频 × 换接口
function shareWebChain(form, S, csrf, firstVideo, next) {
var order = [firstVideo];
for (var oi = 0; oi < S.candidates.length && order.length < 5; oi++) if (S.candidates[oi] !== firstVideo) order.push(S.candidates[oi]);
var methods = [
{ name: "share/add(aid)", url: "https://api.bilibili.com/x/web-interface/share/add", body: function (v) { return "aid=" + v.aid + "&csrf=" + csrf; } },
{ name: "share/finish/add", url: "https://api.bilibili.com/x/share/finish/add", body: function (v) { return "oid=" + v.aid + "&type=2&csrf=" + csrf; } },
{ name: "share/add(bvid)", url: "https://api.bilibili.com/x/web-interface/share/add", body: function (v) { return "bvid=" + v.bvid + "&csrf=" + csrf; } }
];
var tryShare = function (vi, mi) {
if (vi >= order.length) { S.partial = true; return next(); }
if (mi >= methods.length) return tryShare(vi + 1, 0);
var v = order[vi], m = methods[mi];
var shareForm = {}; for (var sk in form) shareForm[sk] = form[sk];
shareForm["Referer"] = "https://www.bilibili.com/video/" + v.bvid + "/";
req({ url: m.url, method: "POST", headers: shareForm, body: m.body(v) }, function (s) {
if (apiOK(s)) { S.share = null; S.shareAccepted++; return next(); }
if (!s) { S.share = null; S.partial = true; return next(); }
tryShare(vi, mi + 1);
});
};
tryShare(0, 0);
}

// 6) 投币
function coinLoop(idx, need, headers, form, S, csrf) {
if (CFG.coin === 0) return extraTasks(headers, form, S, csrf);
if (need <= 0) return extraTasks(headers, form, S, csrf);
if (idx >= S.candidates.length || idx >= 20) { S.partial = true; return extraTasks(headers, form, S, csrf); }
var v = S.candidates[idx];
req({ url: "https://api.bilibili.com/x/web-interface/coin/add", method: "POST", headers: form,
body: "aid=" + v.aid + "&multiply=1&select_like=1&cross_domain=true&csrf=" + csrf },
function (c) {
if (apiOK(c)) {
  S.coinAccepted++;
  return coinLoop(idx + 1, need - 1, headers, form, S, csrf);
}
S.partial = true;
if (!c || Number(c.code) === -104 || Number(c.code) === -111) return extraTasks(headers, form, S, csrf);
coinLoop(idx + 1, need, headers, form, S, csrf);
});
}

// 7) 附加任务：直播签到 -> 银瓜子转硬币 -> 大会员任务，互不中断，最后统一 finish
function extraTasks(headers, form, S, csrf) {
var steps = [];
if (CFG.liveSign) steps.push(function (next) { liveSign(headers, S, next); });
if (CFG.silver) steps.push(function (next) { silver2coin(headers, S, csrf, next); });
if (CFG.vip && S.vipStatus === 1) {
steps.push(function (next) { vipExtraExp(headers, S, csrf, next); });
steps.push(function (next) { bigScoreSign(headers, S, csrf, next); });
}
(function run(i) {
if (i >= steps.length) return finish(headers, S);
steps[i](function () { run(i + 1); });
})(0);
}

// 直播签到（参考脚本中标注已下线：接口若返回失败只记录，不影响其他任务）
function liveSign(headers, S, next) {
req({ url: "https://api.live.bilibili.com/xlive/web-ucenter/v1/sign/DoSign", headers: headers }, function (r) {
if (!apiOK(r) && !(r && Number(r.code) === 1011040)) S.partial = true;
next();
});
}

// 银瓜子转硬币（650 银瓜子 = 1 硬币，每天一次；code=403 为今日已兑换/银瓜子不足）
function silver2coin(headers, S, csrf, next) {
req({ url: "https://api.live.bilibili.com/xlive/revenue/v1/wallet/silver2coin", method: "POST",
headers: { Cookie: headers.Cookie, "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA_WEB },
body: "csrf=" + csrf + "&csrf_token=" + csrf },
function (r) {
if (!apiOK(r) && !(r && Number(r.code) === 403)) S.partial = true;
next();
});
}

// 大会员每日额外经验（+10）：先查状态，未领才领；领取走 App 签名
function vipExtraExp(headers, S, csrf, next) {
if (!S.accessKey) { S.partial = true; return next(); }
var statUrl = "https://api.bilibili.com/x/vip/web/vip_center/v2?csrf=" + csrf + "&access_key=" + S.accessKey + "&appkey=" + APPKEY +
"&statistics=%7B%22appId%22%3A1%2C%22version%22%3A%228.44.0%22%2C%22abtest%22%3A%22%22%2C%22platform%22%3A1%7D";
req({ url: statUrl, headers: headers }, function (r) {
var exp = r && r.data && r.data.experience;
if (!exp || exp.state == null) { S.partial = true; return next(); }
var expClaimed = taskState(exp.state);
if (expClaimed === null) { S.partial = true; return next(); }
if (expClaimed) return next();
var params = {
csrf: csrf, ts: String(Math.floor(Date.now() / 1000)),
buvid: cookieVal(headers.Cookie, "Buvid") || cookieVal(headers.Cookie, "buvid3") || "",
mobi_app: "iphone", platform: "ios", appkey: APPKEY, access_key: S.accessKey
};
req({ url: "https://api.bilibili.com/x/vip/experience/add", method: "POST",
headers: { "Content-Type": "application/x-www-form-urlencoded", "app-key": "iphone", "User-Agent": UA_WEB },
body: appSignBody(params) },
function (a) {
if (!apiOK(a)) S.partial = true;
next();
});
});
}

// 大积分三日签到：先查状态，未签才签
function bigScoreSign(headers, S, csrf, next) {
if (!S.accessKey) { S.partial = true; return next(); }
var statUrl = "https://api.bilibili.com/x/vip/vip_center/sign_in/three_days_sign?csrf=" + csrf + "&access_key=" + S.accessKey + "&appkey=" + APPKEY +
"&statistics=%7B%22appId%22%3A1%2C%22version%22%3A%228.44.0%22%2C%22abtest%22%3A%22%22%2C%22platform%22%3A1%7D";
req({ url: statUrl, headers: headers }, function (r) {
var signed = r && r.data && r.data.three_day_sign && r.data.three_day_sign.signed;
var signedState = taskState(signed);
if (signedState === null) { S.partial = true; return next(); }
if (signedState) return next();
var signForm = {}; for (var k in headers) signForm[k] = headers[k];
signForm["Referer"] = "https://big.bilibili.com/mobile/bigPoint/task";
signForm["Content-Type"] = "application/x-www-form-urlencoded";
req({ url: "https://api.bilibili.com/pgc/activity/score/task/sign2?csrf=" + csrf, method: "POST", headers: signForm,
body: "device=phone&ts=" + Math.floor(Date.now() / 1000) },
function (a) {
if (!apiOK(a)) S.partial = true;
next();
});
});
}

// 8) 汇总：重新查经验进度后发完成通知
function finish(headers, S) {
queryReward(headers, function (reward, meta) {
var r = reward && reward.data;
if (r) rememberReward(S, r);
var primaryComplete = !!r && S.login === true && S.watch === true && S.share === true &&
  S.historyStatus === true && S.coinCount !== null && S.coinCount >= CFG.coin;
if (primaryComplete) {
  try { $persistentStore.write(biliDayKey(), DONE_KEY); } catch (e) {}
}
var summary = {
  watch: verifiedWatch(S),
  share: S.share,
  coins: S.coinCount === null ? null : S.coinCount * 10,
  coinAccepted: S.coinAccepted,
  coinExpected: Math.min(5, S.already + S.coinAccepted),
  login: S.login,
  todayDone: primaryComplete
};
report("summary", summary, S.partial, !r);
done();
});
}

// ================= 分流入口 =================
// 手动 evaluate（编辑器/API）永远优先走签到；其次按声明类型判断抓取；其余走签到
try {
if (IS_MANUAL_EVAL) taskMode();
else if (SCRIPT_TYPE === "http-request") captureMode();
else if (SCRIPT_TYPE === "" && REQ_URL && REQ_URL.indexOf("bilibili.com") >= 0) captureMode(); // 无 $script 时的兜底
else taskMode();
} catch (e) {
report("error");
done({});
}
