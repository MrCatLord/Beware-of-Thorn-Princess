/**
 * QQ音乐每日签到
 *
 * 为什么用“抓取后原样重放”而不是自己拼接口：
 * QQ音乐现在有两套签到，参数和签名都不同，自己拼很容易失效：
 * 1) 积分签到（经典款，chavyleung 脚本用的就是这个）：
 *    POST https://u.y.qq.com/cgi-bin/musicu.fcg
 *    body 里带 UserGrow.UserGrowScore / receive_score（每月首签是 MonthScore）
 *    返回 req_0.data：retCode=0 成功、40001 重复签到，字段 totalDays / todayScore / tomrrowScore（接口原拼写）
 * 2) 绿钻成长值签到（2024 年后的新入口）：
 *    POST https://u6.y.qq.com/cgi-bin/musics.fcg?_webcgikey=EveryDaySignLvzScore&...&sign=...
 *    URL 里带 sign 签名，签名是对 body 算的——只要原样重放抓到的 url+headers+body，签名依然有效。
 * 所以本脚本不猜参数：你在 App 里手动签到一次，脚本把那次请求的 url/headers/body 完整存下来，
 * 之后每天定时原样重放。哪套入口抓到就重放哪套，互不影响（最后抓到的为准）。
 *
 * ⚠️ 先说清不确定性（没在真机验证前不要当已完成）：
 * - 网传“QQ音乐积分任务已下架”指的是金币/积分任务页那套玩法；如果你的 App 里已经找不到
 *   积分签到入口，就用绿钻那个：我的 → 会员/绿钻 → 每日签到，手动签一次即可抓到。
 * - 如果重放时返回登录失效/签名失效，多半是 Cookie 过期，重新打开 App 手动签一次就会刷新存储。
 *
 * Surge 分流（沿用本机其它签到脚本的规矩，不要改）：
 * 1. $trigger == "editor" / "http-api" -> 手动测，一律走签到，忽略编辑器伪造的模拟 $request
 * 2. $script.type == "http-request"  -> 真实流量，走抓取
 * 3. $script.type == "http-response" -> 真实流量，走手动签到结果反馈（只通知，不改响应）
 * 4. 其余（cron 定时 / cron 长按手动 / generic） -> 走签到
 * 每种类型都必须调用且只调用一次 $done()；cron 行必须 timeout=60。
 *
 * 存储 key（$persistentStore 显式 key，跨脚本共享）：
 * qqmusic_sign_url / qqmusic_sign_headers / qqmusic_sign_body / qqmusic_sign_kind / qqmusic_last_notify
 * kind: score=积分签到 | lvz=绿钻成长值签到
 */

// ================= 配置 =================
// 模块里用 #!arguments 改（Capture / Notify / CronTime）。
var CONFIG = {
  capture: true, // 无模块参数时的抓取开关
  notify: true   // 无模块参数时是否通知
};
// =======================================

var K_URL = "qqmusic_sign_url";
var K_HEADERS = "qqmusic_sign_headers";
var K_BODY = "qqmusic_sign_body";
var K_KIND = "qqmusic_sign_kind";
var K_LAST_NOTIFY = "qqmusic_last_notify";
var NOTIFY_GAP = 5 * 60 * 1000; // 抓取通知限频：5 分钟最多一条（学 B 站 v7.1 的防刷屏）

// ---------- 启动诊断 ----------
var TRIGGER = (typeof $trigger !== "undefined" && $trigger) ? String($trigger) : "";
var SCRIPT_TYPE = (typeof $script !== "undefined" && $script && $script.type) ? String($script.type) : "";
var REQ_URL = (typeof $request !== "undefined" && $request && $request.url) ? String($request.url) : "";
console.log("[QQ音乐签到] 启动 trigger=" + (TRIGGER || "<无>") + " script.type=" + (SCRIPT_TYPE || "<无>") + " request.url=" + (REQ_URL || "<无>"));

// ---------- 基础工具 ----------
var _done = false;
function done(ret) {
  if (_done) return;
  _done = true;
  console.log("[QQ音乐签到] 结束");
  if (typeof ret === "undefined") $done(); else $done(ret);
}
function read(key) { try { return $persistentStore.read(key); } catch (e) { console.log("[QQ音乐签到] 读存储异常 " + e); return null; } }
function write(val, key) { try { return $persistentStore.write(val, key); } catch (e) { console.log("[QQ音乐签到] 写存储异常 " + e); return false; } }
function boolVal(v, dft) { if (v === undefined || v === "") return dft; return String(v) !== "false"; }
function notify(title, body) {
  console.log("[QQ音乐签到] " + title + " | " + body);
  try { if (CFG.notify) $notification.post(title, "", body); } catch (e) { console.log("[QQ音乐签到] 通知异常 " + e); }
}
function notifyThrottled(title, body) {
  var last = parseInt(read(K_LAST_NOTIFY) || "0", 10) || 0;
  if (Date.now() - last < NOTIFY_GAP) { console.log("[QQ音乐签到] 抓取通知限频中，跳过"); return; }
  write(String(Date.now()), K_LAST_NOTIFY);
  notify(title, body);
}

// ---------- 参数合并 ----------
function buildCfg() {
  var cfg = { capture: CONFIG.capture, notify: CONFIG.notify };
  function apply(k, v) {
    if (k === "Capture") cfg.capture = boolVal(v, cfg.capture);
    if (k === "Notify") cfg.notify = boolVal(v, cfg.notify);
  }
  if (typeof $argument !== "undefined" && $argument) {
    var raw = String($argument), parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) {}
    if (parsed && typeof parsed === "object") {
      ["Capture", "Notify"].forEach(function (k) { if (parsed[k] !== undefined) apply(k, parsed[k]); });
    } else {
      raw.split("&").forEach(function (kv) {
        var i = kv.indexOf("=");
        if (i <= 0) return;
        apply(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
      });
    }
  }
  return cfg;
}
var CFG = buildCfg();
var IS_MANUAL_EVAL = (TRIGGER === "editor" || TRIGGER === "http-api");
if (IS_MANUAL_EVAL) CFG.notify = true; // 手动测就是要看结果，强制通知

// ---------- 判断一个请求是不是签到请求 ----------
function detectKind(url, body) {
  var b = String(body || ""), u = String(url || "");
  if (u.indexOf("EveryDaySign") >= 0 || b.indexOf("EveryDaySign") >= 0) return "lvz";
  if (b.indexOf("receive_score") >= 0) return "score";
  if (b.indexOf("MonthScore") >= 0) return "score";
  return "";
}
function kindName(kind) { return kind === "lvz" ? "绿钻成长值签到" : "积分签到"; }
function headerVal(headers, name) {
  if (!headers) return "";
  var keys = Object.keys(headers);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === name.toLowerCase()) return String(headers[keys[i]] || "");
  }
  return "";
}

// ---------- 抓取（http-request） ----------
function doCapture() {
  if (!CFG.capture) { console.log("[QQ音乐签到] 抓取已关闭，跳过"); return done({}); }
  var url = REQ_URL;
  var body = (typeof $request !== "undefined" && $request && $request.body) ? String($request.body) : "";
  var headers = (typeof $request !== "undefined" && $request && $request.headers) ? $request.headers : null;
  var kind = detectKind(url, body);
  if (!kind) { console.log("[QQ音乐签到] 非签到请求，放行"); return done({}); }
  if (!headers || !headerVal(headers, "Cookie")) {
    console.log("[QQ音乐签到] 命中签到请求但没有 Cookie 头，不保存");
    return done({});
  }
  var oldBody = read(K_BODY) || "";
  var oldUrl = read(K_URL) || "";
  write(url, K_URL);
  write(JSON.stringify(headers), K_HEADERS);
  write(body, K_BODY);
  write(kind, K_KIND);
  if (oldBody === body && oldUrl === url) {
    console.log("[QQ音乐签到] 签到请求与已存一致，静默更新");
  } else {
    console.log("[QQ音乐签到] 已保存" + kindName(kind) + "请求");
    notifyThrottled("QQ音乐签到", "已抓到" + kindName(kind) + "请求，之后会每天自动签到。抓够了可以在模块里把 Capture 关掉。");
  }
  return done({});
}

// ---------- 手动签到反馈（http-response）：你自己在 App 里签的那次，也给你一条结果通知 ----------
function doCaptureResponse() {
  try {
    var url = REQ_URL;
    var savedUrl = read(K_URL) || "";
    var kind = read(K_KIND) || detectKind(url, "");
    if (!kind || (savedUrl && url !== savedUrl)) return done({});
    var body = (typeof $response !== "undefined" && $response && $response.body) ? String($response.body) : "";
    if (!body) return done({});
    var r = parseSignResult(body, kind);
    if (r.ok) notify("QQ音乐签到", "手动签到成功（" + kindName(kind) + "）" + (r.detail ? "：" + r.detail : ""));
    else console.log("[QQ音乐签到] 手动签到响应未判成功：" + r.detail);
  } catch (e) { console.log("[QQ音乐签到] 反馈异常 " + e); }
  return done({});
}

// ---------- 解析签到返回 ----------
function parseSignResult(text, kind) {
  var obj = null;
  try { obj = JSON.parse(text); } catch (e) { return { ok: false, detail: "返回不是 JSON：" + String(text).slice(0, 120) }; }
  // 积分签到：req_0.data.{retCode,totalDays,todayScore,tomrrowScore,errMsg}；req_* 编号可能变，遍历找
  var keys = Object.keys(obj);
  for (var i = 0; i < keys.length; i++) {
    var req = obj[keys[i]];
    if (req && req.data && typeof req.data.retCode !== "undefined") {
      var d = req.data;
      if (d.retCode === 0) {
        var parts = [];
        if (d.totalDays !== undefined) parts.push("共签 " + d.totalDays + " 天");
        if (d.todayScore !== undefined) parts.push("今日积分 +" + d.todayScore);
        if (d.tomrrowScore !== undefined) parts.push("明日积分 +" + d.tomrrowScore);
        return { ok: true, already: false, detail: parts.join("，") };
      }
      if (d.retCode === 40001) return { ok: true, already: true, detail: d.errMsg || "今天已签到" };
      return { ok: false, detail: "retCode=" + d.retCode + " " + (d.errMsg || "") };
    }
  }
  // 绿钻签到：结构随版本变，做宽松判断——顶层 code=0 且没有明显的失败字样就当成功
  var raw = String(text);
  if (obj.code === 0 || obj.code === "0") {
    if (/已签到|重复签到|already/i.test(raw)) return { ok: true, already: true, detail: "今天已签到" };
    var score = null;
    (function walk(o, depth) {
      if (score !== null || !o || typeof o !== "object" || depth > 4) return;
      var ks = Object.keys(o);
      for (var j = 0; j < ks.length; j++) {
        if (/score|growth|exp/i.test(ks[j]) && (typeof o[ks[j]] === "number" || typeof o[ks[j]] === "string")) { score = ks[j] + "=" + o[ks[j]]; return; }
        walk(o[ks[j]], depth + 1);
      }
    })(obj, 0);
    return { ok: true, already: false, detail: score ? ("获得 " + score) : "" };
  }
  if (/已签到|重复签到/.test(raw)) return { ok: true, already: true, detail: "今天已签到" };
  return { ok: false, detail: "code=" + obj.code + "：" + raw.slice(0, 120) };
}

// ---------- 定时/手动签到（cron / editor / generic）：原样重放抓到的请求，全程只发一条通知 ----------
function doSign() {
  var url = read(K_URL);
  var headersRaw = read(K_HEADERS);
  var body = read(K_BODY);
  var kind = read(K_KIND) || "score";
  if (!url || !headersRaw || !body) {
    notify("QQ音乐签到失败", "还没有抓到签到请求。先开着模块（Capture 打开、MITM 生效），在 QQ音乐 App 里手动签到一次：积分签到在金币/任务页，绿钻签到在「我的 → 会员 → 每日签到」。抓到后会自动通知你。");
    return done();
  }
  var headers = null;
  try { headers = JSON.parse(headersRaw); } catch (e) {}
  if (!headers || !headerVal(headers, "Cookie")) {
    notify("QQ音乐签到失败", "已存的请求里没有 Cookie，多半是存储损坏。在 App 里重新手动签到一次即可刷新。");
    return done();
  }
  // 删掉可能过期的长度头，交给 Surge 按 body 重新算
  Object.keys(headers).forEach(function (k) { if (k.toLowerCase() === "content-length") delete headers[k]; });
  console.log("[QQ音乐签到] 重放" + kindName(kind) + "请求 -> " + url);
  $httpClient.post({ url: url, headers: headers, body: body }, function (err, resp, data) {
    if (err) {
      notify("QQ音乐签到失败", "网络错误：" + err);
      return done();
    }
    var status = resp && resp.status ? resp.status : 0;
    console.log("[QQ音乐签到] 返回 HTTP " + status + " " + String(data || "").slice(0, 300));
    if (status !== 200) {
      notify("QQ音乐签到失败", "HTTP " + status + "，可能登录已过期，在 App 里重新手动签到一次刷新 Cookie。");
      return done();
    }
    var r = parseSignResult(String(data || ""), kind);
    if (r.ok) {
      notify(r.already ? "QQ音乐今日已签到" : "QQ音乐签到成功", (r.detail ? r.detail + "。" : "") + "（" + kindName(kind) + "）");
    } else {
      notify("QQ音乐签到失败", r.detail + "。如果反复失败，在 App 里重新手动签到一次刷新抓取。");
    }
    return done();
  });
}

// ---------- 分流 ----------
if (IS_MANUAL_EVAL) {
  doSign();
} else if (SCRIPT_TYPE === "http-request") {
  doCapture();
} else if (SCRIPT_TYPE === "http-response") {
  doCaptureResponse();
} else {
  doSign();
}
