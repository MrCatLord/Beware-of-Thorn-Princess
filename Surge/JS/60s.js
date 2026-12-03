/**
* 60秒看世界
*
* 数据源：vikiboss/60s 公共 API，GET https://60s.viki.moe/v2/60s
* 返回 data.date / day_of_week / lunar_date / news[15] / tip / link，已实测可用。
* 公共接口是作者自费的调试域名、有每日额度，只在定时/手动时请求一次，不要高频刷。
* v2 起加了兜底链：主接口失败（含 429 限流，2026-12-03 真机实测晚间就是 429）时，
* 自动改抓同一份数据的静态文件（作者仓库 60s-static-host 的 static/60s/<日期>.json，
* 经 jsdmirror / jsDelivr 两个 CDN），静态文件没有星期/农历，星期由脚本按日期算，农历略过。
*
* Surge 注入的全局变量（手册 scripting/api、generic、cron）：
* $trigger: 仅部分启动方式有。"editor"=脚本编辑器里运行，"http-api"=HTTP API evaluate，
* "intent"=快捷指令，"button"=面板点击。真实 cron 定时触发时 $trigger 无值。
* $script: $script.type 是该脚本在配置里声明的类型（cron / generic...），
* 这是判断"我是谁"最可靠的依据。
* $request: 编辑器默认会造一个模拟请求（url=http://www.apple.com/）传进来，
* 所以绝不能只凭"有没有 $request"判断模式（B站签到 v1-v4 就死在这里）。
*
* 因此本脚本的分流优先级：
* 1. $trigger == "editor" / "http-api" -> 用户在手动测脚本，一律走定时任务逻辑（发通知），忽略模拟 $request
* 2. $script.type == "generic" -> 面板触发，只 $done({title, content}) 回填面板，不发通知，避免刷新面板就弹一次
* 3. 其余（cron 定时 / cron 长按手动） -> 走定时任务逻辑
*
* - 每种类型都必须调用且只调用一次 $done()；不调用会等到 timeout（默认仅 5 秒），
* 所以模块里 cron / generic 行都必须写 timeout=60。
* - $httpClient 回调式 API 是手册的标准形式，jsc / webview 两种引擎都支持，本脚本全程回调式，
* 不依赖 Promise / async / fetch。
* - $argument 只在脚本声明里配了 argument 参数时才存在；编辑器运行可通过编辑器设置传入，
* 没传时用下方 CONFIG 的默认值。
*/

// ================= 配置 =================
// 模块里用 #!arguments 改（Notify / CronTime，CronTime 只在模块行里用，脚本本身不读）。
// 编辑器里运行没有模块参数时，用这里的默认值。
var CONFIG = {
notify: true, // 无模块参数时是否发送通知
api: "https://60s.viki.moe/v2/60s" // 数据接口，一般不用改
};
// =======================================

// ---------- 启动诊断：每次运行第一行就把分流依据打全，截图一看便知 ----------
var TRIGGER = (typeof $trigger!== "undefined" && $trigger)? String($trigger): "";
var SCRIPT_TYPE = (typeof $script!== "undefined" && $script && $script.type)? String($script.type): "";
var REQ_URL = (typeof $request!== "undefined" && $request && $request.url)? String($request.url): "";
console.log("[60秒看世界] 启动 trigger=" + (TRIGGER || "<无>") + " script.type=" + (SCRIPT_TYPE || "<无>") + " request.url=" + (REQ_URL || "<无>"));

// ---------- 基础工具 ----------
var _done = false;
function done(ret) {
if (_done) return;
_done = true;
console.log("[60秒看世界] 结束 $done(" + (typeof ret === "undefined"? "": JSON.stringify(ret).slice(0, 200)) + ")");
if (typeof ret === "undefined") $done(); else $done(ret);
}
function notify(title, body) {
console.log("[60秒看世界] " + title + " | " + body);
try { if (CFG.notify) $notification.post(title, "", body);} catch (e) { console.log("[60秒看世界] 通知异常 " + e);}
}

// ---------- 参数合并：CONFIG 默认值 < 模块 $argument ----------
function buildCfg() {
var cfg = { notify: CONFIG.notify, api: CONFIG.api};
if (typeof $argument!== "undefined" && $argument) {
var raw = String($argument), parsed = null;
try { parsed = JSON.parse(raw);} catch (e) {}
if (parsed && typeof parsed === "object") {
if (parsed.Notify!== undefined) cfg.notify = String(parsed.Notify)!== "false";
if (parsed.Api) cfg.api = String(parsed.Api);
} else {
var parts = raw.split("&");
for (var i = 0; i < parts.length; i++) {
var kv = parts[i].split("=");
if (kv.length < 2) continue;
var k = kv[0].trim(), v = kv.slice(1).join("=").trim();
if (k === "Notify") cfg.notify = v!== "false";
if (k === "Api") cfg.api = v;
}
}
}
return cfg;
}
var CFG = buildCfg();
console.log("[60秒看世界] 配置 notify=" + CFG.notify + " api=" + CFG.api);

// ---------- 分流：先看 $trigger，再看 $script.type，绝不看 $request 有无 ----------
var MODE;
if (TRIGGER === "editor" || TRIGGER === "http-api" || TRIGGER === "intent") {
MODE = "cron"; // 手动测脚本：按定时任务跑，发通知
} else if (SCRIPT_TYPE === "generic") {
MODE = "panel"; // 面板：只回填，不发通知
} else {
MODE = "cron"; // cron 定时 / 长按手动
}
console.log("[60秒看世界] 模式=" + MODE);

// ---------- 取数据：主接口 -> 静态 CDN（今日）-> 静态 CDN 备用 -> 静态 CDN（昨日） ----------
function dateStr(offsetDays) {
var t = new Date();
t.setDate(t.getDate() + (offsetDays || 0));
function p(n) { return (n < 10 ? "0" : "") + n; }
return t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate());
}
function getJSON(url, cb) {
$httpClient.get({
url: url,
headers: { "User-Agent": "Surge/60s-reader", "Accept": "application/json"},
timeout: 20
}, function (err, resp, data) {
if (err || !resp || resp.status !== 200 || !data) return cb(null, resp ? resp.status : null, err);
var obj = null;
try { obj = JSON.parse(data); } catch (e) { console.log("[60秒看世界] 解析失败 " + e); }
cb(obj, resp.status, null);
});
}
function fetchNews(cb) {
var today = dateStr(0), yday = dateStr(-1);
var sources = [
{ name: "主接口", url: CFG.api, wrap: true },
{ name: "静态CDN-jsdmirror", url: "https://cdn.jsdmirror.com/gh/vikiboss/60s-static-host@main/static/60s/" + today + ".json", wrap: false },
{ name: "静态CDN-jsdelivr", url: "https://cdn.jsdelivr.net/gh/vikiboss/60s-static-host@main/static/60s/" + today + ".json", wrap: false },
{ name: "静态CDN-昨日", url: "https://cdn.jsdmirror.com/gh/vikiboss/60s-static-host@main/static/60s/" + yday + ".json", wrap: false }
];
(function next(i) {
if (i >= sources.length) return cb(null);
var s = sources[i];
getJSON(s.url, function (obj, status, err) {
var d = obj ? (s.wrap ? obj.data : obj) : null;
if (!d || !d.news || !d.news.length) {
console.log("[60秒看世界] 数据源失败 " + s.name + " status=" + (status || "<无>") + " err=" + (err || ""));
return next(i + 1);
}
if (!d.day_of_week && d.date) {
var m = /^(\d+)-(\d+)-(\d+)$/.exec(d.date);
if (m) d.day_of_week = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][new Date(+m[1], +m[2] - 1, +m[3]).getDay()];
}
console.log("[60秒看世界] 数据源成功 " + s.name);
cb(d);
});
})(0);
}

// ---------- 拼版 ----------
function format(d) {
var title = "60秒看世界 · " + (d.date || "") + (d.day_of_week? " " + d.day_of_week: "");
var lines = [];
if (d.lunar_date) lines.push("农历 " + d.lunar_date);
for (var i = 0; i < d.news.length; i++) lines.push((i + 1) + ". " + d.news[i]);
if (d.tip) lines.push("", "微语：" + d.tip);
return { title: title, body: lines.join("\n")};
}

// ---------- 主流程 ----------
fetchNews(function (d) {
if (!d) {
if (MODE === "panel") return done({ title: "60秒看世界", content: "获取失败，稍后再刷新试试", icon: "newspaper.fill", "icon-color": "#C0392B"});
notify("60秒看世界", "获取失败：主接口和静态 CDN 都没拿到数据，稍后再试。");
return done({});
}
var out = format(d);
console.log("[60秒看世界] 成功 date=" + d.date + " 条数=" + d.news.length);
if (MODE === "panel") {
return done({ title: out.title, content: out.body, icon: "newspaper.fill", "icon-color": "#4A90D9"});
}
notify(out.title, out.body);
done({});
});
