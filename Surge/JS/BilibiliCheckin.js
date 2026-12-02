/**
 * B站每日签到 
 */

// ============ 编辑器手动运行配置 ============
var EDITOR_COOKIE = ""; // 例: "SESSDATA=xxx; bili_jct=xxx; DedeUserID=xxx"
var EDITOR_COIN = 5;    // 编辑器运行时投币数量 0-5
// ============================================

console.log("=== B站签到 v4 启动, trigger=" + (typeof $trigger !== "undefined" ? $trigger : "cron/http") + " ===");

var STORE_KEY = "bili_cookie";
var _done = false;
function done(ret) { if (_done) return; _done = true; if (typeof ret === "undefined") $done(); else $done(ret); }
function storeRead(k) { try { return $persistentStore.read(k); } catch (e) { console.log("storeRead异常:" + e); return null; } }
function storeWrite(v, k) { try { return $persistentStore.write(v, k); } catch (e) { console.log("storeWrite异常:" + e); return false; } }
function notify(title, body) { console.log(title + ": " + body); try { if (NOTIFY) $notification.post(title, "", body); } catch (e) { console.log("通知异常:" + e); } }
function cookieVal(cookie, name) { var m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)")); return m ? decodeURIComponent(m[1]) : ""; }

// ---------- 参数 ----------
function parseArgs() {
  var def = { CaptureCookie: "true", CoinCount: "", Notify: "true", ManualCookie: "" };
  if (typeof $argument === "undefined" || !$argument) return def;
  var raw = String($argument);
  try { var j = JSON.parse(raw); for (var k in j) def[k] = j[k]; return def; } catch (e) {}
  var idx = raw.indexOf("ManualCookie=");
  var rest = raw;
  if (idx >= 0) { def.ManualCookie = raw.slice(idx + 13); rest = raw.slice(0, idx).replace(/&$/, ""); }
  rest.split("&").forEach(function (kv) { var i = kv.indexOf("="); if (i > 0) def[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); });
  return def;
}
var args = parseArgs();
var IS_EDITOR = (typeof $trigger !== "undefined" && $trigger === "editor") || (typeof $argument === "undefined" || !$argument);
var CAPTURE = String(args.CaptureCookie) !== "false";
var NOTIFY = IS_EDITOR ? true : String(args.Notify) !== "false";
var COIN = parseInt(args.CoinCount, 10);
if (isNaN(COIN)) COIN = EDITOR_COIN;
COIN = Math.max(0, Math.min(5, COIN));

// ---------- MD5（纯JS，WBI签名用，已用标准向量校验） ----------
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
function md51(s) {
  var state = [1732584193, -271733879, -1732584194, 271733878];
  var n = s.length;
  var total = (((n + 8) >> 6) + 1) * 16;
  var words = []; for (var i = 0; i < total; i++) words.push(0);
  for (var j = 0; j < n; j++) words[j >> 2] |= s.charCodeAt(j) << ((j % 4) << 3);
  words[n >> 2] |= 0x80 << ((n % 4) << 3);
  words[total - 2] = n * 8;
  for (var k = 0; k < total; k += 16) md5cycle(state, words.slice(k, k + 16));
  return state;
}
function md5(s) {
  var st = md51(unescape(encodeURIComponent(String(s))));
  var out = "";
  for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
    out += ("0" + ((st[i] >> (j * 8 + 4)) & 0xf).toString(16)).slice(-1) + ("0" + ((st[i] >> (j * 8)) & 0xf).toString(16)).slice(-1);
  }
  return out;
}

// ---------- WBI ----------
var MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
function wbiSign(params, imgKey, subKey) {
  var raw = imgKey + subKey;
  var mixin = MIXIN_TAB.map(function (i) { return raw[i]; }).join("").slice(0, 32);
  var p = {}; for (var k in params) p[k] = params[k]; p.wts = Math.floor(Date.now() / 1000);
  var query = Object.keys(p).sort().map(function (k2) { return encodeURIComponent(k2) + "=" + encodeURIComponent(String(p[k2]).replace(/[!'()*]/g, "")); }).join("&");
  return query + "&w_rid=" + md5(query + mixin);
}
function keyFromUrl(u) { var m = String(u || "").match(/\/([a-z0-9]+)\.png/); return m ? m[1] : ""; }

// ---------- 请求（回调版，失败回调 null，不抛异常） ----------
function req(opt, cb) {
  var method = (opt.method || "GET").toLowerCase();
  try {
    $httpClient[method]({ url: opt.url, headers: opt.headers, body: opt.body, timeout: 15 }, function (err, resp, data) {
      if (err) { console.log("请求失败 " + opt.url + " : " + err); return cb(null); }
      try { cb(JSON.parse(data)); } catch (e) { console.log("非JSON返回 " + opt.url); cb(null); }
    });
  } catch (e) { console.log("请求异常 " + opt.url + " : " + e); cb(null); }
}

// ================= 入口 =================
try {
  var IS_CAPTURE = typeof $request !== "undefined" && $request && typeof $request.url === "string" && $request.url.length > 0;
  if (IS_CAPTURE) {
    if (!CAPTURE) { done({}); }
    else {
      var h = $request.headers || {};
      var ck = h["Cookie"] || h["cookie"] || "";
      if (ck && ck.indexOf("SESSDATA") >= 0) {
        if (storeRead(STORE_KEY) !== ck) {
          storeWrite(ck, STORE_KEY);
          notify(ck.indexOf("bili_jct") >= 0 ? "B站 Cookie 抓取成功 ✅" : "B站 Cookie 已抓到但缺 bili_jct ⚠️",
                 ck.indexOf("bili_jct") >= 0 ? "已保存，可关闭抓取开关" : "请改用 Safari 网页版登录后刷新");
        }
      } else { console.log("抓取触发但无 SESSDATA, url=" + $request.url); }
      done({});
    }
  } else {
    runTask();
  }
} catch (e) {
  console.log("顶层异常: " + (e && e.stack ? e.stack : e));
  try { $notification.post("B站签到顶层异常", "", String(e)); } catch (e2) {}
  done();
}

function runTask() {
  notify("B站签到已启动", (IS_EDITOR ? "编辑器手动运行" : "定时/手动运行") + " · 投币 " + COIN + " 枚");
  var cookie = String(EDITOR_COOKIE || "").trim() || String(args.ManualCookie || "").trim() || storeRead(STORE_KEY) || "";
  console.log("Cookie来源长度=" + cookie.length + " editor常驻=" + String(EDITOR_COOKIE || "").length + " 存储=" + String(storeRead(STORE_KEY) || "").length);
  if (String(EDITOR_COOKIE || "").trim()) storeWrite(String(EDITOR_COOKIE).trim(), STORE_KEY);
  if (!cookie) {
    notify("B站签到失败", IS_EDITOR ? "没读到 Cookie：先用模块抓一次，或把 Cookie 粘到脚本顶部 EDITOR_COOKIE 再运行" : "没读到 Cookie，请先开启抓取并登录一次");
    return done();
  }
  var csrf = cookieVal(cookie, "bili_jct");
  if (!csrf) { notify("B站签到失败", "Cookie 缺 bili_jct，请重新抓完整 Cookie"); return done(); }

  var headers = { Cookie: cookie, Referer: "https://www.bilibili.com/", "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" };
  var form = {}; for (var fk in headers) form[fk] = headers[fk]; form["Content-Type"] = "application/x-www-form-urlencoded";
  var S = { logs: [] };

  req({ url: "https://api.bilibili.com/x/web-interface/nav", headers: headers }, function (nav) {
    if (!nav || !nav.data || !nav.data.isLogin) { notify("B站签到失败", "Cookie 已失效/未登录 (nav code=" + (nav && nav.code) + ")，请重新抓取"); return done(); }
    S.uname = nav.data.uname; S.mid = nav.data.mid; S.money = nav.data.money;
    S.level = nav.data.level_info ? nav.data.level_info.current_level : "?";
    S.imgKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.img_url);
    S.subKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.sub_url);
    console.log("登录成功: " + S.uname + " mid=" + S.mid);
    S.logs.push("登录✓");
    req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers: headers }, function (reward) {
      var r = (reward && reward.data) || {};
      S.r = r;
      S.already = Math.floor((r.coins || 0) / 10);
      if (r.watch) S.logs.push("观看✓");
      if (r.share) S.logs.push("分享✓");
      S.logs.push("已投币 " + S.already + "/" + COIN);
      if (r.watch && r.share && S.already >= COIN) return finish(headers, S);
      fetchList(headers, form, S, csrf);
    });
  });
}

function fetchList(headers, form, S, csrf) {
  var url = S.imgKey && S.subKey
    ? "https://api.bilibili.com/x/web-interface/ranking/v2?" + wbiSign({ rid: 0, type: "all" }, S.imgKey, S.subKey)
    : "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all";
  req({ url: url, headers: headers }, function (rank) {
    if ((!rank || rank.code !== 0) && S.imgKey) {
      console.log("WBI排行榜失败 code=" + (rank && rank.code) + "，回退未签名");
      return req({ url: "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all", headers: headers }, function (rank2) { afterList(rank2, headers, form, S, csrf); });
    }
    afterList(rank, headers, form, S, csrf);
  });
}

function afterList(rank, headers, form, S, csrf) {
  S.candidates = (rank && rank.data && rank.data.list) || [];
  console.log("候选视频: " + S.candidates.length);
  if (!S.candidates.length) { S.logs.push("未取到视频列表，观看/分享/投币跳过"); return finish(headers, S); }
  var video = S.candidates[Math.floor(Math.random() * Math.min(10, S.candidates.length))];
  S.video = video;
  req({ url: "https://api.bilibili.com/x/player/pagelist?bvid=" + video.bvid, headers: headers }, function (pages) {
    var cid = pages && pages.data && pages.data[0] ? pages.data[0].cid : video.cid;
    var doWatch = function (next) {
      if (S.r.watch) return next();
      req({ url: "https://api.bilibili.com/x/click-interface/web/heartbeat", method: "POST", headers: form,
        body: "aid=" + video.aid + "&bvid=" + video.bvid + "&cid=" + cid + "&mid=" + S.mid + "&csrf=" + csrf + "&played_time=30&realtime=30&start_ts=" + Math.floor(Date.now() / 1000) + "&type=3&dt=2&play_type=1" },
        function (w) { S.logs.push("观看" + (w && w.code === 0 ? "✓" : "提交(code=" + (w && w.code) + ")")); next(); });
    };
    var doShare = function (next) {
      if (S.r.share) return next();
      req({ url: "https://api.bilibili.com/x/web-interface/share/add", method: "POST", headers: form, body: "bvid=" + video.bvid + "&csrf=" + csrf },
        function (s) { S.logs.push("分享" + (s && s.code === 0 ? "✓" : "失败(code=" + (s && s.code) + ")")); next(); });
    };
    doWatch(function () { doShare(function () { coinLoop(0, COIN - S.already, headers, form, S, csrf); }); });
  });
}

function coinLoop(idx, need, headers, form, S, csrf) {
  if (COIN === 0) { S.logs.push("投币关闭(0)"); return finish(headers, S); }
  if (need <= 0 || idx >= S.candidates.length) return finish(headers, S);
  var v = S.candidates[idx];
  req({ url: "https://api.bilibili.com/x/web-interface/coin/add", method: "POST", headers: form,
    body: "aid=" + v.aid + "&multiply=1&select_like=1&cross_domain=true&csrf=" + csrf },
    function (c) {
      console.log("投币 " + v.bvid + " code=" + (c && c.code) + " " + ((c && c.message) || ""));
      if (c && c.code === 0) { need--; S.logs.push("投币✓ " + v.bvid); }
      if (c && (c.code === -104 || c.code === -111)) return finish(headers, S);
      coinLoop(idx + 1, need, headers, form, S, csrf);
    });
}

function finish(headers, S) {
  req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers: headers }, function (reward) {
    var r = (reward && reward.data) || S.r || {};
    var exp = (r.login ? 5 : 0) + (r.watch ? 10 : 0) + (r.share ? 5 : 0) + (r.coins || 0);
    notify("B站签到完成", S.uname + " · Lv" + S.level + " · 硬币 " + (S.money != null ? S.money : "?") + "\n今日经验 " + exp + "\n" + S.logs.join(" · "));
    done();
  });
}
