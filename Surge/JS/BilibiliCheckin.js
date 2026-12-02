/**
 * B站每日签到 - Surge
 * 功能：登录(签到) / 观看 / 分享 / 投币，自动完成每日经验任务 (满 65 经验)
 *
 * 参数 (在模块里改，不要直接改这里)：
 *   CaptureCookie - 是否开启抓取 Cookie：true / false
 *   CoinCount     - 每日投币数量：0-5，0 = 不投币
 *   Notify        - 是否发送通知：true / false
 *
 */


// ============ 编辑器手动运行配置（只在编辑器运行时生效） ============
const EDITOR_COOKIE = ""; // 例: "SESSDATA=xxx; bili_jct=xxx; DedeUserID=xxx"
const EDITOR_COIN = 5;    // 编辑器运行时投币数量 0-5
// ==================================================================

const STORE_KEY = "bili_cookie";
let _done = false;
function done(ret) {
  if (_done) return;
  _done = true;
  if (typeof ret === "undefined") $done();
  else $done(ret);
}

// ---------- 安全封装：任何环境下某个 API 缺失/异常都不让脚本无声死掉 ----------
function storeRead(k) { try { return $persistentStore.read(k); } catch (e) { return null; } }
function storeWrite(v, k) { try { return $persistentStore.write(v, k); } catch (e) { return false; } }
function notify(title, body, force) {
  console.log(title + ": " + body);
  try { if (force || NOTIFY) $notification.post(title, "", body); } catch (e) {}
}
function cookieVal(cookie, name) {
  const m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? decodeURIComponent(m[1]) : "";
}

// ---------- 参数解析（兼容模块 argument / JSON / 无 argument 的编辑器） ----------
function parseArgs() {
  const def = { CaptureCookie: "true", CoinCount: "", Notify: "true", ManualCookie: "" };
  if (typeof $argument === "undefined" || !$argument) return def;
  const raw = String($argument);
  try { return { ...def, ...JSON.parse(raw) }; } catch (e) {}
  const out = { ...def };
  // ManualCookie 放最后整体提取，避免 Cookie 里的 ; = & 把解析打乱
  const idx = raw.indexOf("ManualCookie=");
  let rest = raw;
  if (idx >= 0) { out.ManualCookie = raw.slice(idx + 13); rest = raw.slice(0, idx).replace(/&$/, ""); }
  rest.split("&").forEach((kv) => {
    const i = kv.indexOf("=");
    if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  });
  return out;
}
const args = parseArgs();
const IS_EDITOR = typeof $argument === "undefined" || !$argument;
const CAPTURE = String(args.CaptureCookie) !== "false";
const NOTIFY = String(args.Notify) !== "false";
let COIN = parseInt(args.CoinCount, 10);
if (isNaN(COIN)) COIN = EDITOR_COIN;
COIN = Math.max(0, Math.min(5, COIN));

// ---------- MD5（纯 JS，Surge 没有 crypto，WBI 签名要用） ----------
function safeAdd(x, y) { const l = (x & 0xffff) + (y & 0xffff); const m = (x >> 16) + (y >> 16) + (l >> 16); return (m << 16) | (l & 0xffff); }
function rotL(n, c) { return (n << c) | (n >>> (32 - c)); }
function cmn(q, a, b, x, s, t) { a = safeAdd(a, safeAdd(safeAdd(q, x), t)); return safeAdd(rotL(a, s), b); }
function ff(a, b, c, d, x, s, t) { return cmn((b & c) | (~b & d), a, b, x, s, t); }
function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & ~d), a, b, x, s, t); }
function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | ~d), a, b, x, s, t); }
function md51(s) {
  const state = [1732584193, -271733879, -1732584194, 271733878];
  const n = s.length;
  const total = (((n + 8) >> 6) + 1) * 16; // 补位后总字数（32位字）
  const words = new Array(total).fill(0);
  for (let i = 0; i < n; i++) words[i >> 2] |= s.charCodeAt(i) << ((i % 4) << 3);
  words[n >> 2] |= 0x80 << ((n % 4) << 3);
  words[total - 2] = n * 8; // 长度低32位，高32位为0（短字符串足够）
  for (let i = 0; i < total; i += 16) md5cycle(state, words.slice(i, i + 16));
  return state;
}
function md5cycle(x, k) {
  let [a, b, c, d] = x;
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
function md5(s) {
  const st = md51(unescape(encodeURIComponent(String(s))));
  let out = "";
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out += ("0" + ((st[i] >> (j * 8 + 4)) & 0xf).toString(16)).slice(-1) + ("0" + ((st[i] >> (j * 8)) & 0xf).toString(16)).slice(-1);
  // 上面拼法等价于标准 hex 输出（已用已知向量在本地校验）
  return out;
}

// ---------- WBI 签名（排行榜等接口现在强制校验，不签返回 -352） ----------
const MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
function wbiSign(params, imgKey, subKey) {
  const mixin = MIXIN_TAB.map((i) => (imgKey + subKey)[i]).join("").slice(0, 32);
  const p = { ...params, wts: Math.floor(Date.now() / 1000) };
  const query = Object.keys(p).sort().map((k) => {
    const v = String(p[k]).replace(/[!'()*]/g, "");
    return encodeURIComponent(k) + "=" + encodeURIComponent(v);
  }).join("&");
  return query + "&w_rid=" + md5(query + mixin);
}
function keyFromUrl(u) { const m = String(u || "").match(/\/([a-z0-9]+)\.png/); return m ? m[1] : ""; }

// ---------- 网络请求：带超时、统一错误处理 ----------
function req(opt) {
  return new Promise((resolve) => {
    const method = (opt.method || "GET").toLowerCase();
    const o = { url: opt.url, headers: opt.headers, body: opt.body, timeout: 15 };
    try {
      $httpClient[method](o, (err, resp, data) => {
        if (err) { console.log("请求失败 " + opt.url + " : " + err); return resolve(null); }
        try { resolve(JSON.parse(data)); } catch (e) { console.log("非JSON返回 " + opt.url); resolve(null); }
      });
    } catch (e) { console.log("请求异常 " + e); resolve(null); }
  });
}

// ================= 入口分流 =================
const IS_CAPTURE = typeof $request !== "undefined" && $request && typeof $request.url === "string" && $request.url.length > 0;

if (IS_CAPTURE) {
  // ---- 抓 Cookie ----
  if (!CAPTURE) { done({}); }
  else {
    const h = $request.headers || {};
    const cookie = h["Cookie"] || h["cookie"] || "";
    if (cookie && cookie.includes("SESSDATA")) {
      if (storeRead(STORE_KEY) !== cookie) {
        storeWrite(cookie, STORE_KEY);
        notify(cookie.includes("bili_jct") ? "B站 Cookie 抓取成功 ✅" : "B站 Cookie 已抓到但缺 bili_jct ⚠️",
               cookie.includes("bili_jct") ? "已保存，可关闭抓取开关" : "请改用 Safari 网页版登录后刷新", true);
      }
    } else {
      console.log("抓取触发但无 SESSDATA, url=" + $request.url);
    }
    done({});
  }
} else {
  // ---- 签到（cron / generic / 编辑器运行都走这里） ----
  run().catch((e) => { notify("B站签到失败", String(e && e.message ? e.message : e), true); done(); });
}

async function run() {
  notify("B站签到已启动", IS_EDITOR ? "编辑器手动运行 · 投币 " + COIN + " 枚" : "投币 " + COIN + " 枚", true);

  // Cookie 来源优先级：编辑器常量 > 模块 ManualCookie 参数 > 持久存储
  let cookie = (EDITOR_COOKIE || "").trim() || String(args.ManualCookie || "").trim() || storeRead(STORE_KEY) || "";
  if (EDITOR_COOKIE) storeWrite(EDITOR_COOKIE.trim(), STORE_KEY);
  if (!cookie) {
    notify("B站签到失败", IS_EDITOR
      ? "没读到 Cookie。两个办法：1) 先用模块抓一次（同文件路径）；2) 把 Cookie 粘到脚本顶部 EDITOR_COOKIE 再运行"
      : "没读到 Cookie，请先开启抓取并登录一次", true);
    return done();
  }
  const csrf = cookieVal(cookie, "bili_jct");
  if (!csrf) { notify("B站签到失败", "Cookie 缺 bili_jct，无法投币/分享，请重新抓完整 Cookie", true); return done(); }

  const headers = { Cookie: cookie, Referer: "https://www.bilibili.com/", "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" };
  const form = { ...headers, "Content-Type": "application/x-www-form-urlencoded" };

  // 1. 登录
  const nav = await req({ url: "https://api.bilibili.com/x/web-interface/nav", headers });
  if (!nav || !nav.data || !nav.data.isLogin) { notify("B站签到失败", "Cookie 已失效或未登录 (nav code=" + (nav && nav.code) + ")，请重新抓取", true); return done(); }
  const { uname, mid, money } = nav.data;
  const level = nav.data.level_info ? nav.data.level_info.current_level : "?";
  console.log("登录成功: " + uname + " mid=" + mid);

  // 2. 今日进度
  let reward = await req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers });
  let r = (reward && reward.data) || {};
  let already = Math.floor((r.coins || 0) / 10);
  const logs = ["登录✓"];
  if (r.watch) logs.push("观看✓");
  if (r.share) logs.push("分享✓");
  logs.push("已投币 " + already + "/" + COIN);

  // 3. 视频列表（WBI 签名版排行榜，失败回退未签名）
  let candidates = [];
  if (!r.watch || !r.share || already < COIN) {
    const imgKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.img_url);
    const subKey = keyFromUrl(nav.data.wbi_img && nav.data.wbi_img.sub_url);
    let rank = null;
    if (imgKey && subKey) rank = await req({ url: "https://api.bilibili.com/x/web-interface/ranking/v2?" + wbiSign({ rid: 0, type: "all" }, imgKey, subKey), headers });
    if (!rank || rank.code !== 0) { console.log("WBI排行榜失败 code=" + (rank && rank.code) + "，回退未签名"); rank = await req({ url: "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all", headers }); }
    candidates = (rank && rank.data && rank.data.list) || [];
    console.log("候选视频: " + candidates.length);
  }

  const video = candidates.length ? candidates[Math.floor(Math.random() * Math.min(10, candidates.length))] : null;
  if (video) {
    const pages = await req({ url: "https://api.bilibili.com/x/player/pagelist?bvid=" + video.bvid, headers });
    const cid = pages && pages.data && pages.data[0] ? pages.data[0].cid : video.cid;
    if (!r.watch) {
      const w = await req({ url: "https://api.bilibili.com/x/click-interface/web/heartbeat", method: "POST", headers: form,
        body: "aid=" + video.aid + "&bvid=" + video.bvid + "&cid=" + cid + "&mid=" + mid + "&csrf=" + csrf + "&played_time=30&realtime=30&start_ts=" + Math.floor(Date.now() / 1000) + "&type=3&dt=2&play_type=1" });
      logs.push("观看" + (w && w.code === 0 ? "✓" : "提交( code=" + (w && w.code) + ")"));
    }
    if (!r.share) {
      const s = await req({ url: "https://api.bilibili.com/x/web-interface/share/add", method: "POST", headers: form, body: "bvid=" + video.bvid + "&csrf=" + csrf });
      logs.push("分享" + (s && s.code === 0 ? "✓" : "失败(code=" + (s && s.code) + ")"));
    }
    let need = COIN - already, idx = 0;
    while (need > 0 && idx < candidates.length) {
      const v = candidates[idx++];
      const c = await req({ url: "https://api.bilibili.com/x/web-interface/coin/add", method: "POST", headers: form,
        body: "aid=" + v.aid + "&multiply=1&select_like=1&cross_domain=true&csrf=" + csrf });
      console.log("投币 " + v.bvid + " code=" + (c && c.code) + " " + (c && c.message || ""));
      if (c && c.code === 0) { need--; logs.push("投币✓ " + v.bvid); }
      if (c && (c.code === -104 || c.code === -111)) break; // 上限 / csrf 错误
    }
    if (COIN === 0) logs.push("投币关闭(0)");
  } else if (!r.watch || !r.share || already < COIN) {
    logs.push("未取到视频列表，观看/分享/投币跳过");
  }

  // 4. 复查并通知（无论前面哪步失败都走到这里，不再无声结束）
  reward = await req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers });
  r = (reward && reward.data) || r;
  const exp = (r.login ? 5 : 0) + (r.watch ? 10 : 0) + (r.share ? 5 : 0) + (r.coins || 0);
  notify("B站签到完成", uname + " · Lv" + level + " · 硬币 " + (money != null ? money : "?") + "\n今日经验 " + exp + "\n" + logs.join(" · "), true);
  done();
}
