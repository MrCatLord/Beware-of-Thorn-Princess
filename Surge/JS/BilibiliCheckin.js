/**
* B站每日签到 
*/

// ================= 配置 =================
// 模块里用 #!arguments 改（CaptureCookie / CoinCount / Notify / CronTime）。
// 编辑器里运行没有模块参数时，用这里的默认值；想临时指定 Cookie 也填这里。
var CONFIG = {
cookie: "", // 兜底 Cookie，一般留空（优先读抓取存下的）；编辑器里读不到存储时才粘到这里
coin: 5, // 无模块参数时的投币数量 0-5
capture: true, // 无模块参数时的抓取开关
notify: true // 无模块参数时是否通知
};
// =======================================

var STORE_KEY = "bili_cookie";

// ---------- 启动诊断：每次运行第一行就把分流依据打全，截图一看便知 ----------
var TRIGGER = (typeof $trigger!== "undefined" && $trigger)? String($trigger): "";
var SCRIPT_TYPE = (typeof $script!== "undefined" && $script && $script.type)? String($script.type): "";
var REQ_URL = (typeof $request!== "undefined" && $request && $request.url)? String($request.url): "";
console.log("[B站签到] 启动 trigger=" + (TRIGGER || "<无>") + " script.type=" + (SCRIPT_TYPE || "<无>") + " request.url=" + (REQ_URL || "<无>"));

// ---------- 基础工具 ----------
var _done = false;
function done(ret) {
if (_done) return;
_done = true;
console.log("[B站签到] 结束 $done(" + (typeof ret === "undefined"? "": JSON.stringify(ret)) + ")");
if (typeof ret === "undefined") $done(); else $done(ret);
}
function storeRead() { try { return $persistentStore.read(STORE_KEY);} catch (e) { console.log("[B站签到] 读存储异常 " + e); return null;}}
function storeWrite(v) { try { return $persistentStore.write(v, STORE_KEY);} catch (e) { console.log("[B站签到] 写存储异常 " + e); return false;}}
function notify(title, body) {
console.log("[B站签到] " + title + " | " + body);
try { if (CFG.notify) $notification.post(title, "", body);} catch (e) { console.log("[B站签到] 通知异常 " + e);}
}
function cookieVal(cookie, name) {
var m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
return m? decodeURIComponent(m[1]): "";
}

// ---------- 参数合并：CONFIG 默认值 < 模块 $argument ----------
function buildCfg() {
var cfg = { cookie: CONFIG.cookie, coin: CONFIG.coin, capture: CONFIG.capture, notify: CONFIG.notify};
if (typeof $argument!== "undefined" && $argument) {
var raw = String($argument), parsed = null;
try { parsed = JSON.parse(raw);} catch (e) {}
if (parsed && typeof parsed === "object") {
if (parsed.CoinCount!== undefined && parsed.CoinCount!== "") cfg.coin = parseInt(parsed.CoinCount, 10);
if (parsed.CaptureCookie!== undefined) cfg.capture = String(parsed.CaptureCookie)!== "false";
if (parsed.Notify!== undefined) cfg.notify = String(parsed.Notify)!== "false";
if (parsed.ManualCookie) cfg.cookie = String(parsed.ManualCookie);
} else {
// k=v&k=v 形式；ManualCookie 约定放在最后整体提取，避免 Cookie 里的;=& 打乱解析
var idx = raw.indexOf("ManualCookie=");
var rest = raw;
if (idx >= 0) { cfg.cookie = raw.slice(idx + "ManualCookie=".length); rest = raw.slice(0, idx).replace(/&$/, "");}
rest.split("&").forEach(function (kv) {
var i = kv.indexOf("=");
if (i <= 0) return;
var k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
if (k === "CoinCount" && v!== "") cfg.coin = parseInt(v, 10);
if (k === "CaptureCookie") cfg.capture = v!== "false";
if (k === "Notify") cfg.notify = v!== "false";
});
}
}
if (isNaN(cfg.coin)) cfg.coin = 5;
cfg.coin = Math.max(0, Math.min(5, cfg.coin));
return cfg;
}
var CFG = buildCfg();
var IS_MANUAL_EVAL = (TRIGGER === "editor" || TRIGGER === "http-api");
if (IS_MANUAL_EVAL) CFG.notify = true; // 手动测就是要看结果，强制通知

// ---------- MD5（纯 JS，WBI 签名用；已用 RFC 1321 标准向量校验通过） ----------
function safeAdd(x, y) { var l = (x & 0xffff) + (y & 0xffff); var m = (x >> 16) + (y >> 16) + (l >> 16); return (m << 16) | (l & 0xffff);}
function rotL(n, c) { return (n << c) | (n >>> (32 - c));}
function cmn(q, a, b, x, s, t) { a = safeAdd(a, safeAdd(safeAdd(q, x), t)); return safeAdd(rotL(a, s), b);}
function ff(a, b, c, d, x, s, t) { return cmn((b & c) | (~b & d), a, b, x, s, t);}
function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & ~d), a, b, x, s, t);}
function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t);}
function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | ~d), a, b, x, s, t);}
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
function wbiSign(params, imgKey, subKey) {
var raw = imgKey + subKey;
var mixin = MIXIN_TAB.map(function (i) { return raw[i];}).join("").slice(0, 32);
var p = {}; for (var k in params) p[k] = params[k];
p.wts = Math.floor(Date.now() / 1000);
var query = Object.keys(p).sort().map(function (k2) {
return encodeURIComponent(k2) + "=" + encodeURIComponent(String(p[k2]).replace(/[!'()*]/g, ""));
}).join("&");
return query + "&w_rid=" + md5hex(query + mixin);
}
function keyFromUrl(u) { var m = String(u || "").match(/\/([a-z0-9]+)\.png/); return m? m[1]: "";}

// ---------- 网络请求（回调式，失败回调 null 并打日志，永不抛异常） ----------
function req(opt, cb) {
var method = (opt.method || "GET").toLowerCase();
try {
$httpClient[method]({ url: opt.url, headers: opt.headers, body: opt.body, timeout: 15}, function (err, resp, data) {
if (err) { console.log("[B站签到] 请求失败 " + opt.url + " -> " + err); return cb(null);}
try { cb(JSON.parse(data));}
catch (e) { console.log("[B站签到] 非JSON返回 " + opt.url); cb(null);}
});
} catch (e) { console.log("[B站签到] 请求异常 " + opt.url + " -> " + e); cb(null);}
}

// ================= 分流入口 =================
function captureMode() {
console.log("[B站签到] 模式=抓Cookie");
if (!CFG.capture) return done({});
var h = (typeof $request!== "undefined" && $request && $request.headers) || {};
var ck = h["Cookie"] || h["cookie"] || "";
if (ck && ck.indexOf("SESSDATA") >= 0) {
if (storeRead()!== ck) {
storeWrite(ck);
notify(ck.indexOf("bili_jct") >= 0? "B站 Cookie 抓取成功 ✅": "B站 Cookie 已抓到但缺 bili_jct ⚠️",
ck.indexOf("bili_jct") >= 0? "已保存，可在模块里关闭抓取开关": "投币/分享需要 bili_jct，请用 Safari 网页版登录后刷新");
} else console.log("[B站签到] Cookie 未变化，跳过");
} else {
console.log("[B站签到] 本次请求无 SESSDATA，不保存");
}
done({});
}

function taskMode() {
console.log("[B站签到] 模式=签到 来源=" + (TRIGGER || SCRIPT_TYPE || "cron"));
notify("B站签到已启动", "投币目标 " + CFG.coin + " 枚");

var cookie = String(CFG.cookie || "").trim() || storeRead() || "";
console.log("[B站签到] Cookie 长度=" + cookie.length + "（参数=" + String(CFG.cookie || "").length + " 存储=" + String(storeRead() || "").length + "）");
if (String(CFG.cookie || "").trim()) storeWrite(String(CFG.cookie).trim());
if (!cookie) {
notify("B站签到失败", "没读到 Cookie：先用模块抓一次；或把 Cookie 填到脚本顶部 CONFIG.cookie 再运行");
return done();
}
var csrf = cookieVal(cookie, "bili_jct");
if (!csrf) { notify("B站签到失败", "Cookie 缺 bili_jct，无法投币/分享，请重新抓完整 Cookie"); return done();}

var headers = {
Cookie: cookie,
Referer: "https://www.bilibili.com/",
"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
};
var form = {}; for (var fk in headers) form[fk] = headers[fk];
form["Content-Type"] = "application/x-www-form-urlencoded";
form["Origin"] = "https://www.bilibili.com"; // 写操作接口查 Origin/Referer，缺了容易 -403 访问权限不足

var S = { logs: [], candidates: [], already: 0, r: {}};

// 1) nav：确认登录（访问即完成每日登录经验）
req({ url: "https://api.bilibili.com/x/web-interface/nav", headers: headers}, function (nav) {
if (!nav ||!nav.data ||!nav.data.isLogin) {
notify("B站签到失败", "Cookie 已失效/未登录（nav code=" + (nav && nav.code) + "），请重新抓取");
return done();
}
S.uname = nav.data.uname; S.mid = nav.data.mid; S.money = nav.data.money;
S.level = nav.data.level_info? nav.data.level_info.current_level: "?";
S.imgKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.img_url);
S.subKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.sub_url);
S.logs.push("登录✓");
console.log("[B站签到] 登录成功 " + S.uname + " mid=" + S.mid + " Lv" + S.level);

// 2) 今日经验进度
req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers: headers}, function (reward) {
S.r = (reward && reward.data) || {};
S.already = Math.floor((S.r.coins || 0) / 10);
if (S.r.watch) S.logs.push("观看✓");
if (S.r.share) S.logs.push("分享✓");
S.logs.push("已投币 " + S.already + "/" + CFG.coin);
if (S.r.watch && S.r.share && S.already >= CFG.coin) return finish(headers, S);
fetchList(headers, form, S, csrf);
});
});
}

function fetchList(headers, form, S, csrf) {
var signed = (S.imgKey && S.subKey)
? "https://api.bilibili.com/x/web-interface/ranking/v2?" + wbiSign({ rid: 0, type: "all"}, S.imgKey, S.subKey)
: null;
var plain = "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all";
var use = function (url, isRetry) {
req({ url: url, headers: headers}, function (rank) {
if ((!rank || rank.code!== 0) &&!isRetry) {
console.log("[B站签到] 排行榜失败 code=" + (rank && rank.code) + "，回退未签名接口");
return use(plain, true);
}
afterList(rank, headers, form, S, csrf);
});
};
use(signed || plain,!!signed? false: true);
}

function afterList(rank, headers, form, S, csrf) {
S.candidates = (rank && rank.data && rank.data.list) || [];
console.log("[B站签到] 候选视频=" + S.candidates.length);
if (!S.candidates.length) { S.logs.push("未取到视频列表，观看/分享/投币跳过"); return finish(headers, S);}
var video = S.candidates[Math.floor(Math.random() * Math.min(10, S.candidates.length))];
req({ url: "https://api.bilibili.com/x/player/pagelist?bvid=" + video.bvid, headers: headers}, function (pages) {
var cid = (pages && pages.data && pages.data[0])? pages.data[0].cid: video.cid;
var doWatch = function (next) {
if (S.r.watch) return next();
req({ url: "https://api.bilibili.com/x/click-interface/web/heartbeat", method: "POST", headers: form,
body: "aid=" + video.aid + "&bvid=" + video.bvid + "&cid=" + cid + "&mid=" + S.mid + "&csrf=" + csrf +
"&played_time=30&realtime=30&start_ts=" + Math.floor(Date.now() / 1000) + "&type=3&dt=2&play_type=1"},
function (w) { S.logs.push("观看" + (w && w.code === 0? "✓": "提交(code=" + (w && w.code) + ")")); next();});
};
var doShare = function (next) {
if (S.r.share) return next();
var shareForm = {}; for (var sk in form) shareForm[sk] = form[sk];
shareForm["Referer"] = "https://www.bilibili.com/video/" + video.bvid + "/";
req({ url: "https://api.bilibili.com/x/web-interface/share/add", method: "POST", headers: shareForm,
body: "bvid=" + video.bvid + "&csrf=" + csrf},
function (s) {
console.log("[B站签到] 分享返回 code=" + (s && s.code) + " message=" + ((s && s.message) || ""));
S.logs.push("分享" + (s && s.code === 0 ? "✓" : "失败(code=" + (s && s.code) + " " + ((s && s.message) || "") + ")"));
next();
});
};
doWatch(function () { doShare(function () { coinLoop(0, CFG.coin - S.already, headers, form, S, csrf);});});
});
}

function coinLoop(idx, need, headers, form, S, csrf) {
if (CFG.coin === 0) { S.logs.push("投币关闭(0)"); return finish(headers, S);}
if (need <= 0 || idx >= S.candidates.length) return finish(headers, S);
var v = S.candidates[idx];
req({ url: "https://api.bilibili.com/x/web-interface/coin/add", method: "POST", headers: form,
body: "aid=" + v.aid + "&multiply=1&select_like=1&cross_domain=true&csrf=" + csrf},
function (c) {
console.log("[B站签到] 投币 " + v.bvid + " code=" + (c && c.code) + " " + ((c && c.message) || ""));
if (c && c.code === 0) { need--; S.logs.push("投币✓ " + v.bvid);}
if (c && (c.code === -104 || c.code === -111)) return finish(headers, S); // -104 今日上限 / -111 csrf失效
coinLoop(idx + 1, need, headers, form, S, csrf);
});
}

function finish(headers, S) {
req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers: headers}, function (reward) {
var r = (reward && reward.data) || S.r || {};
var exp = (r.login? 5: 0) + (r.watch? 10: 0) + (r.share? 5: 0) + (r.coins || 0);
notify("B站签到完成", S.uname + " · Lv" + S.level + " · 硬币 " + (S.money!= null? S.money: "?") +
"\n今日经验 " + exp + "\n" + S.logs.join(" · "));
done();
});
}

// 分流：手动 evaluate（编辑器/API）永远优先走签到；其次按声明类型判断抓取；其余走签到
try {
if (IS_MANUAL_EVAL) taskMode();
else if (SCRIPT_TYPE === "http-request") captureMode();
else if (SCRIPT_TYPE === "" && REQ_URL && REQ_URL.indexOf("bilibili.com") >= 0) captureMode(); // 无 $script 时的兜底
else taskMode();
} catch (e) {
console.log("[B站签到] 顶层异常 " + (e && e.stack? e.stack: e));
try { $notification.post("B站签到异常", "", String(e));} catch (e2) {}
done();
}
