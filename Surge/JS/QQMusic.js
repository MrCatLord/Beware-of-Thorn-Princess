/**
 * QQ音乐每日签到 v1.2 - Surge 单文件（抓签到请求 + 定时重放签到 + 编辑器手动运行）
 *
 * v1.2 改动（针对真机抓不到、且全程无通知的反馈）：
 * - 抓取脚本只要被触发，哪怕没识别出签到字段，也会发一条诊断通知（单独限频 5 分钟），
 *   并把命中的 URL 和 body 前 200 字打进日志——用来区分「脚本根本没被触发」和「触发了但字段对不上」。
 * - 命中签到请求但缺 Cookie 头时也发诊断通知，不再只写日志。
 * - detectKind 放宽：body 带 UserGrow / LvzScore / SignIn 相关字段也算命中候选。
 *
 * v1.1 改动：参数全部可编辑。
 * - 模块参数（Surge 里 模块 → QQ音乐每日签到 → 编辑参数）：Capture / Notify / SignMode / CronTime
 * - SignMode 新增：both=积分和绿钻都签（默认）/ score=只签积分 / lvz=只签绿钻成长值。
 *   为此抓取改成双槽存储：积分请求存 score 槽、绿钻请求存 lvz 槽，互不覆盖（v1 是最后抓到的覆盖前一个）。
 *   v1 已存的老数据会自动迁移进对应槽，不用重新抓。
 * - 编辑器里运行没有模块参数时，用下方 CONFIG 的默认值，改 CONFIG 一样生效。
 *
 * 原理（v1 起）：抓取后原样重放，不自己拼接口参数。
 * QQ音乐有两套签到：1) 积分签到 POST u.y.qq.com/cgi-bin/musicu.fcg，body 带 receive_score
 * （每月首签 MonthScore），返回 req_0.data.retCode=0 成功 / 40001 重复，字段 totalDays/todayScore/tomrrowScore；
 * 2) 绿钻成长值签到 POST u6.y.qq.com/cgi-bin/musics.fcg?_webcgikey=EveryDaySignLvzScore，URL 带 sign 签名
 * （对 body 算的，原样重放依然有效）。你在 App 里手动签一次，脚本存下那次 url/headers/body，之后定时重放。
 *
 * ⚠️ 未真机验证前不要当已完成：网传“积分任务已下架”指金币任务页那套；App 里找不到积分入口就用
 * 绿钻入口（我的 → 会员/绿钻 → 每日签到）手动签一次抓取。重放报登录/签名失效多半是 Cookie 过期，
 * 重新打开 App 手动签一次即刷新对应槽。
 *
 * Surge 分流（沿用本机其它签到脚本的规矩，不要改）：
 * 1. $trigger == "editor" / "http-api" -> 手动测，一律走签到，忽略编辑器伪造的模拟 $request
 * 2. $script.type == "http-request"  -> 真实流量，走抓取
 * 3. $script.type == "http-response" -> 真实流量，走手动签到结果反馈（只通知，不改响应）
 * 4. 其余（cron 定时 / cron 长按手动 / generic） -> 走签到
 * 每种类型都必须调用且只调用一次 $done()；cron 行必须 timeout=60。
 *
 * 存储 key：qqmusic_sign_score_{url,headers,body} / qqmusic_sign_lvz_{url,headers,body} / qqmusic_last_notify
 * v1 老 key（qqmusic_sign_url 等）只用于一次性迁移。
 */

// ================= 配置（无模块参数时的默认值，编辑器运行改这里） =================
var CONFIG = {
  capture: true, // 抓取开关
  notify: true,  // 是否通知
  signMode: "both" // both=都签 / score=只积分 / lvz=只绿钻
};
// =======================================

var KINDS = ["score", "lvz"];
var K_LAST_NOTIFY = "qqmusic_last_notify";
var NOTIFY_GAP = 5 * 60 * 1000; // 抓取通知限频：5 分钟最多一条

function slotKey(kind, part) { return "qqmusic_sign_" + kind + "_" + part; }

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
var K_LAST_DIAG = "qqmusic_last_diag";
function notifyDiag(body) {
  var last = parseInt(read(K_LAST_DIAG) || "0", 10) || 0;
  if (Date.now() - last < NOTIFY_GAP) { console.log("[QQ音乐签到] 诊断通知限频中，跳过"); return; }
  write(String(Date.now()), K_LAST_DIAG);
  notify("QQ音乐签到诊断", body);
}

// ---------- 参数合并：CONFIG 默认值 < 模块 $argument ----------
function buildCfg() {
  var cfg = { capture: CONFIG.capture, notify: CONFIG.notify, signMode: String(CONFIG.signMode || "both").toLowerCase() };
  function apply(k, v) {
    if (k === "Capture") cfg.capture = boolVal(v, cfg.capture);
    if (k === "Notify") cfg.notify = boolVal(v, cfg.notify);
    if (k === "SignMode" && v !== "") cfg.signMode = String(v).toLowerCase();
  }
  if (typeof $argument !== "undefined" && $argument) {
    var raw = String($argument), parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) {}
    if (parsed && typeof parsed === "object") {
      ["Capture", "Notify", "SignMode"].forEach(function (k) { if (parsed[k] !== undefined) apply(k, parsed[k]); });
    } else {
      raw.split("&").forEach(function (kv) {
        var i = kv.indexOf("=");
        if (i <= 0) return;
        apply(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
      });
    }
  }
  if (["both", "score", "lvz"].indexOf(cfg.signMode) < 0) cfg.signMode = "both";
  return cfg;
}
var CFG = buildCfg();
var IS_MANUAL_EVAL = (TRIGGER === "editor" || TRIGGER === "http-api");
if (IS_MANUAL_EVAL) CFG.notify = true; // 手动测就是要看结果，强制通知
console.log("[QQ音乐签到] 参数 Capture=" + CFG.capture + " Notify=" + CFG.notify + " SignMode=" + CFG.signMode);

// ---------- v1 老数据迁移（只跑一次，进对应槽） ----------
(function migrateLegacy() {
  var oldUrl = read("qqmusic_sign_url"), oldKind = read("qqmusic_sign_kind");
  if (!oldUrl || (oldKind !== "score" && oldKind !== "lvz")) return;
  if (read(slotKey(oldKind, "url"))) return;
  write(oldUrl, slotKey(oldKind, "url"));
  write(read("qqmusic_sign_headers") || "", slotKey(oldKind, "headers"));
  write(read("qqmusic_sign_body") || "", slotKey(oldKind, "body"));
  console.log("[QQ音乐签到] 已迁移 v1 存储到 " + oldKind + " 槽");
})();

// ---------- 判断一个请求是不是签到请求 ----------
function detectKind(url, body) {
  var b = String(body || ""), u = String(url || "");
  if (u.indexOf("EveryDaySign") >= 0 || b.indexOf("EveryDaySign") >= 0) return "lvz";
  if (b.indexOf("LvzScore") >= 0 || b.indexOf("SignLvz") >= 0) return "lvz";
  if (b.indexOf("receive_score") >= 0) return "score";
  if (b.indexOf("MonthScore") >= 0) return "score";
  if (b.indexOf("UserGrowScore") >= 0 || b.indexOf("UserGrow") >= 0) return "score";
  return "";
}
function kindName(kind) { return kind === "lvz" ? "绿钻成长值" : "积分"; }
function headerVal(headers, name) {
  if (!headers) return "";
  var keys = Object.keys(headers);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === name.toLowerCase()) return String(headers[keys[i]] || "");
  }
  return "";
}
function getSlot(kind) {
  var url = read(slotKey(kind, "url")), headers = read(slotKey(kind, "headers")), body = read(slotKey(kind, "body"));
  if (!url || !headers || !body) return null;
  return { kind: kind, url: url, headersRaw: headers, body: body };
}

// ---------- 抓取（http-request）：按类型存进各自的槽 ----------
function doCapture() {
  if (!CFG.capture) { console.log("[QQ音乐签到] 抓取已关闭，跳过"); return done({}); }
  var url = REQ_URL;
  var body = (typeof $request !== "undefined" && $request && $request.body) ? String($request.body) : "";
  var headers = (typeof $request !== "undefined" && $request && $request.headers) ? $request.headers : null;
  var kind = detectKind(url, body);
  if (!kind) {
    console.log("[QQ音乐签到] 非签到请求，放行 url=" + url + " body前200=" + body.slice(0, 200));
    notifyDiag("抓取脚本有被触发，但这个请求没识别出签到字段。\nURL: " + url.slice(0, 120) + "\nbody前120字: " + body.slice(0, 120) + "\n把这条通知截图发我，我按真实字段改识别规则。注意：今天已经签过到的话，再点签到不会再发签到请求，要等明天未签时抓。");
    return done({});
  }
  if (!headers || !headerVal(headers, "Cookie")) {
    console.log("[QQ音乐签到] 命中签到请求但没有 Cookie 头，不保存");
    notifyDiag("命中了" + kindName(kind) + "签到请求，但请求头里没有 Cookie，没保存。多半是 MITM 没解密成功，检查 Surge 的 MITM 证书是否已信任、u.y.qq.com / u6.y.qq.com 是否在解密名单里。");
    return done({});
  }
  var oldBody = read(slotKey(kind, "body")) || "";
  var oldUrl = read(slotKey(kind, "url")) || "";
  write(url, slotKey(kind, "url"));
  write(JSON.stringify(headers), slotKey(kind, "headers"));
  write(body, slotKey(kind, "body"));
  if (oldBody === body && oldUrl === url) {
    console.log("[QQ音乐签到] " + kindName(kind) + "请求与已存一致，静默更新");
  } else {
    console.log("[QQ音乐签到] 已保存" + kindName(kind) + "签到请求");
    notifyThrottled("QQ音乐签到", "已抓到" + kindName(kind) + "签到请求。当前 SignMode=" + CFG.signMode + (CFG.signMode === "both" ? "，两种都抓到才会都签。" : "。") + "抓够了可以在模块参数里把 Capture 关掉。");
  }
  return done({});
}

// ---------- 手动签到反馈（http-response） ----------
function doCaptureResponse() {
  try {
    var kind = "";
    for (var i = 0; i < KINDS.length; i++) {
      var s = getSlot(KINDS[i]);
      if (s && s.url === REQ_URL) { kind = KINDS[i]; break; }
    }
    if (!kind) kind = detectKind(REQ_URL, "");
    if (!kind) return done({});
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

// ---------- 定时/手动签到：按 SignMode 依次重放，最后合并成一条通知 ----------
function doSign() {
  var targets = [];
  var wanted = CFG.signMode === "both" ? KINDS : [CFG.signMode];
  wanted.forEach(function (k) { var s = getSlot(k); if (s) targets.push(s); });
  if (!targets.length) {
    var miss = CFG.signMode === "both" ? "积分和绿钻都" : kindName(CFG.signMode);
    notify("QQ音乐签到失败", "还没有抓到" + miss + "的签到请求。先开着模块（Capture 打开、MITM 生效），在 QQ音乐 App 里手动签到一次：积分在金币/任务页，绿钻在「我的 → 会员 → 每日签到」。抓到后会自动通知你。");
    return done();
  }
  var lines = [], failed = false, idx = 0;
  function next() {
    if (idx >= targets.length) {
      var title = failed ? "QQ音乐签到有失败" : (lines.every(function (l) { return l.already; }) ? "QQ音乐今日已签到" : "QQ音乐签到成功");
      notify(title, lines.map(function (l) { return l.text; }).join("\n"));
      return done();
    }
    var slot = targets[idx++];
    var headers = null;
    try { headers = JSON.parse(slot.headersRaw); } catch (e) {}
    if (!headers || !headerVal(headers, "Cookie")) {
      failed = true;
      lines.push({ already: false, text: kindName(slot.kind) + "：已存请求没有 Cookie，重新在 App 里手动签一次刷新" });
      return next();
    }
    Object.keys(headers).forEach(function (k) { if (k.toLowerCase() === "content-length") delete headers[k]; });
    console.log("[QQ音乐签到] 重放" + kindName(slot.kind) + "请求 -> " + slot.url);
    $httpClient.post({ url: slot.url, headers: headers, body: slot.body }, function (err, resp, data) {
      if (err) {
        failed = true;
        lines.push({ already: false, text: kindName(slot.kind) + "：网络错误 " + err });
        return next();
      }
      var status = resp && resp.status ? resp.status : 0;
      console.log("[QQ音乐签到] " + kindName(slot.kind) + "返回 HTTP " + status + " " + String(data || "").slice(0, 300));
      if (status !== 200) {
        failed = true;
        lines.push({ already: false, text: kindName(slot.kind) + "：HTTP " + status + "，可能登录过期，App 里重新手动签一次" });
        return next();
      }
      var r = parseSignResult(String(data || ""), slot.kind);
      if (!r.ok) failed = true;
      lines.push({ already: !!r.already, text: kindName(slot.kind) + "：" + (r.ok ? (r.already ? "今日已签到" : "成功" + (r.detail ? "，" + r.detail : "")) : "失败，" + r.detail) });
      return next();
    });
  }
  next();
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
