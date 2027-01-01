/**
* Surge iOS 6 - IP Detection
* IP 类型 / 纯净度 / 入口 IP / 落地 IP
*
* 只测 IPv4 出口。出口按运营方分组投票：Cloudflare（Trace 为主、icanhazip
* 备用，合计一票）/ AWS checkip / ipify / ident.me；IPPure / ip.sb 不投票，
* 只提供评分与地理兜底。回显全失败时才退回这两家投票。ipify_fallback=0 可让
* ipify 不参与投票。拒绝混用不同出口的地理信息。
* 评分只取匹配落地 IPv4 的 IPPure 接口。缺分最多重试一次，仍无分显示 —。
* 地区各源等权投票，先看支持的来源数；IPinfo 字段优先级最高。
* ipinfo=0 可关闭，ipinfo_token=xxx 可填自己的 token 提高配额。
* 地理每轮实时查询；cache=1 可开启按 IP 缓存 6 小时（默认关）。
* 落地运营商用 RIPEstat 的 BGP 宣告 ASN 校准（ripestat=0 可关闭）。
* entrance_geo=0 可停止单独查询入口归属地。仅向 HTTPS 地址发起检测。
* 地区来源：IPinfo / IPQuery / DB-IP / GeoJS / IPLocate。
* 类型证据：IPPure 定住宅，ProxyCheck 补商业/移动/机房标签，
* IPQuery/IPLocate/IPLogs 机房标志两家一致或落在已知机房 ASN
* 才算强证据，单家忽略（iplogs=0 可关 IPLogs）；
* 任一源声称住宅却落在骨干/机房 ASN 或 IPXO 等租赁段显示伪家宽，
* 住宅+商业显示住宅/商业，代理标记独立追加。ipwho.is 与 CleanIP 在真机上
* 反复 Read stream EOF / 403，已剔除，不再发请求。
* ProxyCheck 每轮参与类型判定（proxycheck=0 关闭，proxycheck_key=xxx
* 可填免费 key 提高额度）；score_fallback=1 时 IPPure 缺分用其 risk 兜底。
* 单源或投票分裂时照常显示面板，末尾标注未验证/不一致，不再放弃整面板。
* 入口与落地相同时复用归属地。出口不一致时只采用匹配所选出口的带标记记录。
*/



// =====================================
// 1. 基础配置
// =====================================

const CFG = {
timeout: 5,
totalTimeout: 16,

icon: "bolt.fill",
iconColor: "#30D158",
warnColor: "#FF9F0A",
errorColor: "#EF476F",

ippure: "https://my.ippure.com/v1/info",
cfTrace: "https://1.1.1.1/cdn-cgi/trace",
ipSB: "https://api-ipv4.ip.sb/geoip",

ipify: "https://api.ipify.org?format=json",
icanhaz: "https://ipv4.icanhazip.com/",
ident: "https://v4.ident.me/",
iplocate: "https://www.iplocate.io/api/lookup/",

awsCheck: "https://checkip.amazonaws.com/",
ripeStat: "https://stat.ripe.net/data/",
proxyCheck: "https://proxycheck.io/v2/",
ipLogs: "https://iplogs.com/v1/lookup/",
ipQuery: "https://api.ipquery.io/",
ipinfo: "https://ipinfo.io/",
dbip: "https://api.db-ip.com/v2/free/",
geojs: "https://get.geojs.io/v1/ip/geo/"
};

const DEFAULT_TITLE = "IP信息";

let PANEL_TITLE = DEFAULT_TITLE;
let IPINFO_TOKEN = "";
let PROXYCHECK_KEY = "";
let finished = false;
let totalTimer = null;

// =====================================
// 2. 模块参数
// =====================================

function parseArguments(raw) {
const result = {};
if (!raw || typeof raw!== "string") return result;

raw.split("&").forEach(item => {
const index = item.indexOf("=");
if (index < 0) return;
try {
const key = decodeURIComponent(item.slice(0, index).replace(/\+/g, " "));
const value = decodeURIComponent(item.slice(index + 1).replace(/\+/g, " "));
result[key] = value;
} catch (e) {}
});

return result;
}

const args = parseArguments(typeof $argument === "string"? $argument: "");

PANEL_TITLE = args.panel_title || DEFAULT_TITLE;
IPINFO_TOKEN = (args.ipinfo_token || "").trim();
PROXYCHECK_KEY = (args.proxycheck_key || "").trim();

CFG.icon = args.panel_icon || CFG.icon;
CFG.iconColor = args.panel_color || CFG.iconColor;

if (args.timeout && Number(args.timeout) > 0) {
CFG.timeout = Math.max(2, Math.min(Number(args.timeout), 15));
}
if (args.total_timeout && Number(args.total_timeout) > 0) {
CFG.totalTimeout = Math.max(8, Math.min(Number(args.total_timeout), 30));
}

// =====================================
// 3. 统一结束面板（ok / warn / error 三态）
// =====================================

function finish(content, mode) {
if (finished) return;
finished = true;

if (totalTimer) {
clearTimeout(totalTimer);
totalTimer = null;
}

// 兼容旧调用：true = error，false/undefined = ok
const state = mode === true? "error": mode === "warn"? "warn": mode === "error"? "error": "ok";
const color = state === "error"? CFG.errorColor: state === "warn"? CFG.warnColor: CFG.iconColor;

$done({
title: PANEL_TITLE,
content: content,
icon: CFG.icon,
"icon-color": color
});
}

// =====================================
// 4. HTTP 请求
// =====================================

function request(url, extraHeaders, timeoutSec) {
if (finished || !/^https:\/\//i.test(url)) return Promise.resolve(null);
return new Promise(resolve => {
try {
const headers = Object.assign(
{
"User-Agent":
"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
"Cache-Control": "no-cache",
Connection: "close",
Pragma: "no-cache"
},
extraHeaders || {}
);

$httpClient.get({ url: url, timeout: timeoutSec > 0 ? timeoutSec : CFG.timeout, headers: headers}, (error, response, body) => {
if (error ||!response || response.status < 200 || response.status >= 300) {
resolve(null);
return;
}
resolve(body || null);
});
} catch (e) {
resolve(null);
}
});
}

async function getJSON(url, extraHeaders, timeoutSec) {
const body = await request(url, extraHeaders, timeoutSec);
if (!body) return null;
try {
return JSON.parse(body);
} catch (e) {
return null;
}
}

// =====================================
// 5. IP 地址校验与标准化
// =====================================

function normalizeIP(value) {
if (typeof value!== "string") return null;

let ip = value.trim().toLowerCase();
if (!ip) return null;

// IPv4 嵌入式 IPv6，如::ffff:1.2.3.4 / 64:ff9b::1.2.3.4
if (ip.includes(".") && ip.includes(":")) {
const match = ip.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
if (!match) return null;
const v4 = match[1].split(".").map(Number);
if (v4.some(n =>!Number.isFinite(n) || n < 0 || n > 255)) return null;

// IPv4-mapped 直接还原为 IPv4
const prefix = ip.slice(0, ip.length - match[1].length);
if (prefix === "::ffff:" || prefix === "0:0:0:0:0:ffff:") {
return v4.join(".");
}
const hi = ((v4[0] << 8) | v4[1]).toString(16);
const lo = ((v4[2] << 8) | v4[3]).toString(16);
ip = ip.slice(0, ip.length - match[1].length) + hi + ":" + lo;
}

// IPv4
const ipv4 = ip.split(".");
if (ipv4.length === 4 &&!ip.includes(":")) {
if (!ipv4.every(part => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255)) {
return null;
}
return ipv4.map(part => String(Number(part))).join(".");
}

// IPv6
if (!ip.includes(":")) return null;
if (!/^[0-9a-f:.]+$/i.test(ip)) return null;
if ((ip.match(/::/g) || []).length > 1) return null;

const compressed = ip.includes("::");
const parts = ip.split("::");
const left = parts[0]? parts[0].split(":"): [];
const right = compressed && parts[1]? parts[1].split(":"): [];
const all = left.concat(right);

if (all.some(group =>!/^[0-9a-f]{1,4}$/.test(group))) return null;
if ((!compressed && all.length!== 8) || (compressed && all.length > 7)) return null;

const groups = compressed? left.concat(Array(8 - all.length).fill("0"), right): all;
const normalized = groups.map(group => parseInt(group || "0", 16).toString(16));

// IPv4-mapped IPv6（十六进制形式）
if (normalized.slice(0, 5).every(x => x === "0") && normalized[5] === "ffff") {
const a = parseInt(normalized[6], 16);
const b = parseInt(normalized[7], 16);
return [a >> 8, a & 255, b >> 8, b & 255].join(".");
}

return normalized.join(":");
}

function isPrivateOrLoopbackIP(ip) {
if (!ip) return true;

if (ip.includes(".")) {
const p = ip.split(".").map(Number);
if (p[0] === 0 || p[0] >= 224 || p[0] === 10 || p[0] === 127) return true;
if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true;
if (p[0] === 192 && p[1] === 0 && p[2] === 2) return true;
if (p[0] === 198 && p[1] === 51 && p[2] === 100) return true;
if (p[0] === 203 && p[1] === 0 && p[2] === 113) return true;
if (p[0] === 192 && p[1] === 168) return true;
if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
if (p[0] === 169 && p[1] === 254) return true;
if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT 100.64.0.0/10
if (p[0] === 192 && p[1] === 0 && p[2] === 0) return true;
return false;
}

if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return true;
const first = parseInt(ip.split(":")[0] || "0", 16);
if (first >= 0xfe80 && first <= 0xfebf) return true; // fe80::/10 链路本地
if (first < 0x2000 || first > 0x3fff || ip.startsWith("2001:db8:")) return true;
return false;
}

// =====================================
// 6. Cloudflare Trace（IP + 国家码）
// =====================================

function parseTrace(body) {
if (!body || typeof body!== "string") return { ip: null, loc: ""};
const ipMatch = body.match(/^ip=(.+)$/m);
const locMatch = body.match(/^loc=(.+)$/m);
return {
ip: ipMatch? normalizeIP(ipMatch[1]): null,
loc: locMatch? locMatch[1].trim().toUpperCase(): ""
};
}

// =====================================
// 7. 多源出口 IP 检测与一致性交叉验证
// =====================================

function verifyOutboundConsistency(entries) {
const bySource = new Map();
for (const e of entries) {
  const ip = normalizeIP(e?.ip);
  if (e?.key && ip && !ip.includes(":") && !isPrivateOrLoopbackIP(ip)) bySource.set(e.key, {key:e.key, ip});
}
const validEntries = Array.from(bySource.values());
if (!validEntries.length) {
return { ip: null, conflict: false, consensus: "none", count: 0, topCount: 0, votes: {}};
}

// 先比较支持该出口的来源数。仅同票时按回显服务的独立性排序：
// Cloudflare 与 icanhazip 同属 Cloudflare，权重故意拉开避免同运营方双票决胜；
// IPPure / ip.sb 是数据库服务，只在回显全失败时兜底投票，权重最低。
const sourceRank = { cf: 7, aws: 6, ipify: 5, ident: 4, pure: 3, sb: 2 };
const voteMap = {};

for (const item of validEntries) {
if (!voteMap[item.ip]) voteMap[item.ip] = { ip: item.ip, count: 0, sources: [], bestRank: 0};
voteMap[item.ip].count += 1;
voteMap[item.ip].sources.push(item.key);
const rank = sourceRank[item.key] || 0;
if (rank > voteMap[item.ip].bestRank) voteMap[item.ip].bestRank = rank;
}

const groups = Object.values(voteMap).sort((a, b) => {
if (b.count!== a.count) return b.count - a.count;
return b.bestRank - a.bestRank;
});

const top = groups[0];
const uniqueIPCount = groups.length;
const hasMajority = top.count >= 2 && top.count > validEntries.length / 2;
const isUnanimous = uniqueIPCount === 1 && validEntries.length >= 2;

return {
ip: top.ip,
conflict: uniqueIPCount > 1,
consensus: validEntries.length === 1 ? "single" : isUnanimous? "unanimous": hasMajority? "majority": "split",
count: validEntries.length,
topCount: top.count,
votes: voteMap
};
}

// 本轮唯一标记：拼到 IPPure / CF 两个探测请求的 URL 上。最近请求记录写入有
// 延迟，上一轮的记录会迟到混进列表，且与本轮记录 URL 完全相同、无从分辨——
// 这正是节点名总慢一拍的原因。带上每轮不同的标记后，只认带本轮标记的记录，
// 迟到的旧记录再像也不是本轮的。
let RUN_TAG = "";
function ensureRunTag() {
if (!RUN_TAG) {
RUN_TAG = "rt" + Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36);
}
return RUN_TAG;
}
function tagged(url) {
return url + (url.includes("?") ? "&" : "?") + "v=" + ensureRunTag();
}

async function getOutboundSources() {
// 出口投票只用纯回显服务；IPPure / ip.sb 并发抓取只为评分与地理兜底。
// 全部请求带本轮标记，入口/节点名只认带标记的记录。
const [pure, traceBody, sb, ipifyRaw, icanhazBody, awsBody, identBody] = await Promise.all([
getJSON(tagged(CFG.ippure)),
request(tagged(CFG.cfTrace)),
getJSON(tagged(CFG.ipSB)),
args.ipify_fallback === "0" ? Promise.resolve(null) : getJSON(tagged(CFG.ipify)),
request(tagged(CFG.icanhaz)),
request(tagged(CFG.awsCheck)),
request(tagged(CFG.ident))
]);

const trace = parseTrace(traceBody);
const plainIP = body => {
const ip = normalizeIP(typeof body === "string" ? body.trim() : "");
return ip && !ip.includes(":") ? ip : null;
};

const results = {
cf: trace.ip,
cfLoc: trace.loc,
ipify: plainIP(ipifyRaw?.ip),
icanhaz: plainIP(icanhazBody),
aws: plainIP(awsBody),
ident: plainIP(identBody),
sb: normalizeIP(sb?.ip),
pure: normalizeIP(pure?.ip),
pureData: pure,
sbData: sb
};

// Cloudflare 与 icanhazip 同运营方，合并为一票：Trace 为主，
// Trace 无有效结果时才用 icanhazip 顶上，不重复计票。
const echoEntries = [
{ key: "cf", ip: results.cf || results.icanhaz},
{ key: "aws", ip: results.aws},
{ key: "ipify", ip: results.ipify},
{ key: "ident", ip: results.ident}
].filter(item => item.ip);

let verification = verifyOutboundConsistency(echoEntries);
let total = args.ipify_fallback === "0" ? 3 : 4;
let fallbackUsed = false;

// 回显全失败才退回数据库服务的出口字段投票，避免整面板放弃。
if (!verification.ip) {
fallbackUsed = true;
total = 2;
verification = verifyOutboundConsistency([
{ key: "pure", ip: results.pure},
{ key: "sb", ip: results.sb}
].filter(item => item.ip));
}

return {
ip: verification.ip,
conflict: verification.conflict,
consensus: verification.consensus,
count: verification.count,
topCount: verification.topCount,
total: total,
fallbackUsed: fallbackUsed,
votes: verification.votes,
sources: results
};
}

// =====================================
// 8. 评分与布尔解析
// =====================================

function pureMatchesIP(pure, ip) {
return!!(pure && normalizeIP(pure.ip) && normalizeIP(pure.ip) === normalizeIP(ip));
}

function validScore(value) {
if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
const n = Number(value);
return Number.isFinite(n) && n >= 0 && n <= 100? n: null;
}

function parseBooleanFlag(value) {
if (value === true || value === 1) return true;
if (value === false || value === 0) return false;
if (typeof value === "string") {
const v = value.trim().toLowerCase();
if (["true", "1", "yes"].includes(v)) return true;
if (["false", "0", "no"].includes(v)) return false;
}
return null;
}

// =====================================
// 10. IPPure
// =====================================

function getIPPureData(ip, pure) {
if (!pureMatchesIP(pure, ip)) return null;
return {
source: "IPPure",
ip: normalizeIP(pure.ip),
score: normalizeIP(ip).includes(":") ? null : validScore(pure.fraudScore),
residential: parseBooleanFlag(pure.isResidential),
broadcast: parseBooleanFlag(pure.isBroadcast),
geo: {
countryCode: String(pure.countryCode || pure.country_code || pure.countrycode || "").toUpperCase(),
country: pure.country || "",
region: pure.region || pure.regionName || pure.state || "",
city: pure.city || "",
isp: pure.isp || pure.org || pure.organization || pure.asnName || pure.asOrganization || ""
}
};
}


// IPPure FAQ 说明 IPv6 暂无系数。IPv4 只接受同一出口的分数。
// https://ippure.com/faq.html  https://ippure.com/MyIP-Info-API.html
async function resolvePure(ip, initial) {
if (ip.includes(":") || initial?.score != null) return initial;
const retry = getIPPureData(ip, await getJSON(CFG.ippure + "?retry=" + Date.now(), null, 3.5));
if (!retry) return initial;
if (!initial) return retry;
return {
...initial,
score: retry.score,
residential: initial.residential ?? retry.residential,
broadcast: initial.broadcast ?? retry.broadcast
};
}

// ProxyCheck 每轮参与类型判定：type 有 Residential / Business / Wireless /
// Hosting 四种，另有 proxy 标记与 risk 分。proxycheck=0 关闭；无 key
// 100 次/日（按查询方 IP 共享），proxycheck_key=xxx 填免费 key 涨到
// 1000 次/日。risk 只在 score_fallback=1 且 IPPure 缺分时兜底并标注来源，
// 不与 IPPure 分数混算。
async function getProxyCheck(ip) {
if (args.proxycheck === "0" || !ip || ip.includes(":")) return null;
const url = CFG.proxyCheck + encodeURIComponent(ip) + "?vpn=1&risk=1&asn=1" +
(PROXYCHECK_KEY ? "&key=" + encodeURIComponent(PROXYCHECK_KEY) : "");
const data = await getJSON(url, null, 3.5);
const entry = data && typeof data === "object" ? data[ip] : null;
if (!entry) return null;
const type = String(entry.type || entry.network?.type || "").toLowerCase();
return {
residential: type === "residential" ? true : null,
business: type === "business",
mobile: type === "wireless",
hosting: type === "hosting",
proxy: String(entry.proxy || "").toLowerCase() === "yes",
// organisation 落在 IP 租赁市场（IPXO）名下 = 租赁段，包装家宽的直接证据。
lease: /\b(ipxo|scaleit)\b/i.test(String(entry.organisation || entry.organization || "")),
risk: validScore(entry.risk)
};
}

// IPLogs 免 key 给 type（residential/datacenter 等）与 is_hosting，
// 作第三张机房票与住宅声称补位。iplogs=0 关闭；失败静默缺席。
async function getIPLogs(ip) {
if (args.iplogs === "0" || !ip || ip.includes(":")) return null;
const data = await getJSON(CFG.ipLogs + encodeURIComponent(ip), null, 3.5);
if (!data || typeof data !== "object" || data.ip !== ip) return null;
const type = String(data.type || "").toLowerCase();
return {
residential: type === "residential" ? true : null,
hosting: data.is_hosting === true || type === "datacenter",
proxy: data.is_proxy === true || data.is_vpn === true
};
}

// 骨干网 ASN：这类网络不做家庭宽带接入，住宅判定落在这里多半是
// 骨干段被包装成家宽出售。名单取常见骨干，宁缺毋滥。
const BACKBONE_ASNS = new Set([
"174",   // Cogent
"3257",  // GTT
"5580",  // GTT
"6939",  // Hurricane Electric
"4229",  // Zenlayer
"21859", // Zenlayer
"35916", // Multacom
"40065", // CNServers
"2914",  // NTT
"3356",  // Lumen
"1299",  // Arelion
"6461",  // Zayo
"6453"   // Tata Communications
]);

// 已知机房/云与住宅代理骨干 ASN（IPLogs 公开数据集，CC-BY 4.0，
// 2027-01-01 取 datacenter 类与 residential-proxy-backbones 两表合并，
// CDN 类不收）。落在这些 ASN 本身就是强机房证据。
const HOSTING_ASNS = new Set([
"15169","16509","14618","8075","32934","714","2906", // Google/AWS/Azure/Meta/Apple/Netflix
"24940","14061","16276","20473", // Hetzner/DigitalOcean/OVH/Vultr
"45102","36351","60781","30633","28573","7203","395954", // Alibaba/IBM/Leaseweb
"36352","29802","32097","46562","40676","19437","32748", // ColoCrossing/Hivelocity 等
"33387","11878","23470","46475","20278","3842","199524",
"63018","14315","63023","46573","51852","212238","55286",
"202422","9009","206264","204957","49505","43350","62240","16247"
]);

// 网络接入方式和住宅属性分开判断。移动网络本身不证明是住宅宽带。
function getIPType(pureData, flags = {}) {
const mobile = flags?.mobile === true || flags?.pcMobile === true;
// 机房只认强证据：ProxyCheck 显式 Hosting 类型，或 IPQuery 与 IPLocate
// 两家同时阳性。单家标志直接忽略，不推翻也不单独定机房。
const asnNum = String(flags?.asn || "").replace(/^AS/i, "");
const hostingStrong = flags?.pcHosting === true || (flags?.hostingVotes || 0) >= 2 ||
HOSTING_ASNS.has(asnNum);
const business = flags?.business === true;
// IPPure 是住宅主判；它明确非住宅时，ProxyCheck 的住宅标签不推翻，
// 只在 IPPure 缺失时补位。
const residential = pureData?.residential === true ||
(pureData?.residential !== false && flags?.residential === true);
// 任一源声称住宅（IPPure 或 ProxyCheck）就算住宅声称；IPPure 否决只
// 压掉干净的住宅显示，声称与骨干/租赁/强机房证据冲突时仍是伪家宽。
const residentialClaim = pureData?.residential === true || flags?.residential === true;
const backbone = BACKBONE_ASNS.has(asnNum);
let type = "未知";
// 住宅声称 + 强机房证据、骨干 ASN 或租赁段 = 伪家宽。商业不等于机房：
// 住宅+商业显示住宅/商业，不掩盖分歧。
if (residentialClaim && (hostingStrong || backbone || flags?.lease === true ||
(pureData?.residential === false && (flags?.hostingVotes || 0) >= 1))) {
type = "伪家宽 IP";
} else if (hostingStrong) {
type = "机房 IP";
} else if (mobile) {
type = "移动/无线 IP";
} else if (residential) {
type = business ? "住宅/商业 IP" : "住宅 IP";
} else if (business) {
type = "商业 IP";
} else if (pureData?.residential === false) {
type = "非住宅 IP";
}
// 代理/VPN 是使用特征，与住宅/机房不是互斥维度，独立追加标记，
// 不推翻主类型（住宅代理仍是住宅出口）。
if (flags?.proxy === true || flags?.vpn === true) type += " · 代理标记";

// 原生/广播以 IPPure 为主；它缺失时用注册国 vs 使用国对比兜底
// （注册国来自 RIPEstat whois，使用国是面板国家投票结果）。
let attribute = "无法确认";
if (typeof pureData?.broadcast === "boolean") {
attribute = pureData.broadcast ? "广播 IP" : "原生 IP";
} else if (/^[A-Z]{2}$/.test(flags?.regCountry || "") &&
/^[A-Z]{2}$/.test(flags?.geoCountry || "")) {
attribute = flags.regCountry === flags.geoCountry ? "原生 IP" : "广播 IP";
}
return {type, attribute};
}

// =====================================
// 15. 地区名称标准化
// =====================================

function cleanAreaName(value) {
if (!value || typeof value!== "string") return "";
return value.trim().replace(/\s+/g, " ");
}

const MUNICIPALITIES = {
北京: "北京", 北京市: "北京", beijing: "北京", "beijing shi": "北京",
上海: "上海", 上海市: "上海", shanghai: "上海", "shanghai shi": "上海",
天津: "天津", 天津市: "天津", tianjin: "天津", "tianjin shi": "天津",
重庆: "重庆", 重庆市: "重庆", chongqing: "重庆", "chongqing shi": "重庆"
};

function getMunicipality(value) {
const key = placeKey(value).replace(/(?:city|municipality|shi|province|sheng)$/,"");
return placeName(MUNICIPALITIES,key);
}

// 中国省份英文名 -> 中文名（英文源兜底用）
const CN_PROVINCE_EN = {
anhui: "安徽", fujian: "福建", gansu: "甘肃", guangdong: "广东", guizhou: "贵州",
hainan: "海南", hebei: "河北", heilongjiang: "黑龙江", henan: "河南", hubei: "湖北",
hunan: "湖南", jiangsu: "江苏", jiangxi: "江西", jilin: "吉林", liaoning: "辽宁",
qinghai: "青海", shaanxi: "陕西", shandong: "山东", shanxi: "山西", sichuan: "四川",
yunnan: "云南", zhejiang: "浙江",
"guangxi": "广西", "inner mongolia": "内蒙古", "nei mongol": "内蒙古",
ningxia: "宁夏", xinjiang: "新疆", xizang: "西藏", tibet: "西藏"
};


const CN_CITIES = {
"广东":{"guangzhou":"广州","shenzhen":"深圳","zhuhai":"珠海","shantou":"汕头","foshan":"佛山","shaoguan":"韶关","zhanjiang":"湛江","zhaoqing":"肇庆","jiangmen":"江门","maoming":"茂名","huizhou":"惠州","meizhou":"梅州","shanwei":"汕尾","heyuan":"河源","yangjiang":"阳江","qingyuan":"清远","dongguan":"东莞","zhongshan":"中山","chaozhou":"潮州","jieyang":"揭阳","yunfu":"云浮","canton":"广州"},
"江苏":{"nanjing":"南京","wuxi":"无锡","xuzhou":"徐州","changzhou":"常州","suzhou":"苏州","nantong":"南通","lianyungang":"连云港","huaian":"淮安","yancheng":"盐城","yangzhou":"扬州","zhenjiang":"镇江","taizhou":"泰州","suqian":"宿迁","kunshan":"昆山","changshu":"常熟","jiangyin":"江阴","zhangjiagang":"张家港"},
"浙江":{"hangzhou":"杭州","ningbo":"宁波","wenzhou":"温州","jiaxing":"嘉兴","huzhou":"湖州","shaoxing":"绍兴","jinhua":"金华","quzhou":"衢州","zhoushan":"舟山","taizhou":"台州","lishui":"丽水","yiwu":"义乌"},
"安徽":{"hefei":"合肥","wuhu":"芜湖","bengbu":"蚌埠","huainan":"淮南","maanshan":"马鞍山","huaibei":"淮北","tongling":"铜陵","anqing":"安庆","huangshan":"黄山","chuzhou":"滁州","fuyang":"阜阳","suzhou":"宿州","luan":"六安","bozhou":"亳州","chizhou":"池州","xuancheng":"宣城"},
"福建":{"fuzhou":"福州","xiamen":"厦门","putian":"莆田","sanming":"三明","quanzhou":"泉州","zhangzhou":"漳州","nanping":"南平","longyan":"龙岩","ningde":"宁德","amoy":"厦门"},
"江西":{"nanchang":"南昌","jingdezhen":"景德镇","pingxiang":"萍乡","jiujiang":"九江","xinyu":"新余","yingtan":"鹰潭","ganzhou":"赣州","jian":"吉安","yichun":"宜春","fuzhou":"抚州","shangrao":"上饶"},
"山东":{"jinan":"济南","qingdao":"青岛","zibo":"淄博","zaozhuang":"枣庄","dongying":"东营","yantai":"烟台","weifang":"潍坊","jining":"济宁","taian":"泰安","weihai":"威海","rizhao":"日照","linyi":"临沂","dezhou":"德州","liaocheng":"聊城","binzhou":"滨州","heze":"菏泽","tsingtao":"青岛"},
"河北":{"shijiazhuang":"石家庄","tangshan":"唐山","qinhuangdao":"秦皇岛","handan":"邯郸","xingtai":"邢台","baoding":"保定","zhangjiakou":"张家口","chengde":"承德","cangzhou":"沧州","langfang":"廊坊","hengshui":"衡水"},
"河南":{"zhengzhou":"郑州","kaifeng":"开封","luoyang":"洛阳","pingdingshan":"平顶山","anyang":"安阳","hebi":"鹤壁","xinxiang":"新乡","jiaozuo":"焦作","puyang":"濮阳","xuchang":"许昌","luohe":"漯河","sanmenxia":"三门峡","nanyang":"南阳","shangqiu":"商丘","xinyang":"信阳","zhoukou":"周口","zhumadian":"驻马店","jiyuan":"济源"},
"湖北":{"wuhan":"武汉","huangshi":"黄石","shiyan":"十堰","yichang":"宜昌","xiangyang":"襄阳","ezhou":"鄂州","jingmen":"荆门","xiaogan":"孝感","jingzhou":"荆州","huanggang":"黄冈","xianning":"咸宁","suizhou":"随州","enshi":"恩施","xiantao":"仙桃","qianjiang":"潜江","tianmen":"天门"},
"湖南":{"changsha":"长沙","zhuzhou":"株洲","xiangtan":"湘潭","hengyang":"衡阳","shaoyang":"邵阳","yueyang":"岳阳","changde":"常德","zhangjiajie":"张家界","yiyang":"益阳","chenzhou":"郴州","yongzhou":"永州","huaihua":"怀化","loudi":"娄底","xiangxi":"湘西"},
"山西":{"taiyuan":"太原","datong":"大同","yangquan":"阳泉","changzhi":"长治","jincheng":"晋城","shuozhou":"朔州","jinzhong":"晋中","yuncheng":"运城","xinzhou":"忻州","linfen":"临汾","lvliang":"吕梁","luliang":"吕梁"},
"陕西":{"xian":"西安","tongchuan":"铜川","baoji":"宝鸡","xianyang":"咸阳","weinan":"渭南","yanan":"延安","hanzhong":"汉中","yulin":"榆林","ankang":"安康","shangluo":"商洛"},
"辽宁":{"shenyang":"沈阳","dalian":"大连","anshan":"鞍山","fushun":"抚顺","benxi":"本溪","dandong":"丹东","jinzhou":"锦州","yingkou":"营口","fuxin":"阜新","liaoyang":"辽阳","panjin":"盘锦","tieling":"铁岭","chaoyang":"朝阳","huludao":"葫芦岛"},
"吉林":{"changchun":"长春","jilin":"吉林","siping":"四平","liaoyuan":"辽源","tonghua":"通化","baishan":"白山","songyuan":"松原","baicheng":"白城","yanbian":"延边","yanji":"延吉"},
"黑龙江":{"harbin":"哈尔滨","haerbin":"哈尔滨","qiqihar":"齐齐哈尔","jixi":"鸡西","hegang":"鹤岗","shuangyashan":"双鸭山","daqing":"大庆","yichun":"伊春","jiamusi":"佳木斯","qitaihe":"七台河","mudanjiang":"牡丹江","heihe":"黑河","suihua":"绥化","daxinganling":"大兴安岭"},
"内蒙古":{"hohhot":"呼和浩特","huhehaote":"呼和浩特","baotou":"包头","wuhai":"乌海","chifeng":"赤峰","tongliao":"通辽","ordos":"鄂尔多斯","eerduosi":"鄂尔多斯","hulunbuir":"呼伦贝尔","bayannur":"巴彦淖尔","ulanquab":"乌兰察布","wulanchabu":"乌兰察布","xingan":"兴安盟","xilingol":"锡林郭勒盟","alxa":"阿拉善盟"},
"四川":{"chengdu":"成都","zigong":"自贡","panzhihua":"攀枝花","luzhou":"泸州","deyang":"德阳","mianyang":"绵阳","guangyuan":"广元","suining":"遂宁","neijiang":"内江","leshan":"乐山","nanchong":"南充","meishan":"眉山","yibin":"宜宾","guangan":"广安","dazhou":"达州","yaan":"雅安","bazhong":"巴中","ziyang":"资阳","aba":"阿坝","garze":"甘孜","ganzi":"甘孜","liangshan":"凉山","xichang":"西昌"},
"云南":{"kunming":"昆明","qujing":"曲靖","yuxi":"玉溪","baoshan":"保山","zhaotong":"昭通","lijiang":"丽江","puer":"普洱","lincang":"临沧","chuxiong":"楚雄","honghe":"红河","wenshan":"文山","xishuangbanna":"西双版纳","dali":"大理","dehong":"德宏","nujiang":"怒江","diqing":"迪庆"},
"贵州":{"guiyang":"贵阳","liupanshui":"六盘水","zunyi":"遵义","anshun":"安顺","bijie":"毕节","tongren":"铜仁","qiandongnan":"黔东南","qiannan":"黔南","qianxinan":"黔西南"},
"广西":{"nanning":"南宁","liuzhou":"柳州","guilin":"桂林","wuzhou":"梧州","beihai":"北海","fangchenggang":"防城港","qinzhou":"钦州","guigang":"贵港","yulin":"玉林","baise":"百色","hezhou":"贺州","hechi":"河池","laibin":"来宾","chongzuo":"崇左"},
"海南":{"haikou":"海口","sanya":"三亚","sansha":"三沙","danzhou":"儋州","qionghai":"琼海","wenchang":"文昌"},
"甘肃":{"lanzhou":"兰州","jiayuguan":"嘉峪关","jinchang":"金昌","baiyin":"白银","tianshui":"天水","wuwei":"武威","zhangye":"张掖","pingliang":"平凉","jiuquan":"酒泉","qingyang":"庆阳","dingxi":"定西","longnan":"陇南","linxia":"临夏","gannan":"甘南"},
"宁夏":{"yinchuan":"银川","shizuishan":"石嘴山","wuzhong":"吴忠","guyuan":"固原","zhongwei":"中卫"},
"青海":{"xining":"西宁","haidong":"海东","haibei":"海北","huangnan":"黄南","hainan":"海南","guoluo":"果洛","yushu":"玉树","haixi":"海西"},
"新疆":{"urumqi":"乌鲁木齐","wulumuqi":"乌鲁木齐","kelamayi":"克拉玛依","karamay":"克拉玛依","turpan":"吐鲁番","hami":"哈密","changji":"昌吉","bortala":"博尔塔拉","bayingolin":"巴音郭楞","aksu":"阿克苏","kizilsu":"克孜勒苏","kashgar":"喀什","kashi":"喀什","hotan":"和田","ili":"伊犁","tacheng":"塔城","altay":"阿勒泰","shihezi":"石河子","korla":"库尔勒","yining":"伊宁"},
"西藏":{"lhasa":"拉萨","lasa":"拉萨","shigatse":"日喀则","xigaze":"日喀则","chamdo":"昌都","nyingchi":"林芝","shannan":"山南","nagqu":"那曲","ngari":"阿里"}
};
const TW_PLACES = {"taipei":"台北","newtaipei":"新北","newtaipeicity":"新北","xinbei":"新北","taoyuan":"桃园","taichung":"台中","tainan":"台南","kaohsiung":"高雄","keelung":"基隆","hsinchu":"新竹","chiayi":"嘉义","miaoli":"苗栗","changhua":"彰化","nantou":"南投","yunlin":"云林","pingtung":"屏东","yilan":"宜兰","hualien":"花莲","taitung":"台东","penghu":"澎湖","kinmen":"金门","lienchiang":"连江","banqiao":"板桥","banciao":"板桥","xindian":"新店","zhongli":"中坜","neihu":"内湖","taibei":"台北"};
const WORLD_PLACES = {
"US":{"california":"加利福尼亚州","losangeles":"洛杉矶","sanjose":"圣何塞","sanfrancisco":"旧金山","santaclara":"圣克拉拉","fremont":"弗里蒙特","sunnyvale":"森尼韦尔","sandiego":"圣迭戈","sacramento":"萨克拉门托","siliconvalley":"硅谷","paloalto":"帕洛阿尔托","irvine":"尔湾","portland":"波特兰","hillsboro":"希尔斯伯勒","oregon":"俄勒冈州","washington":"华盛顿","seattle":"西雅图","bellevue":"贝尔维尤","quincy":"昆西","washingtondc":"华盛顿特区","districtofcolumbia":"哥伦比亚特区","newyork":"纽约","newyorkcity":"纽约","brooklyn":"布鲁克林","queens":"皇后区","buffalo":"布法罗","albany":"奥尔巴尼","manhattan":"曼哈顿","newjersey":"新泽西州","secaucus":"锡考克斯","newark":"纽瓦克","piscataway":"皮斯卡特维","illinois":"伊利诺伊州","chicago":"芝加哥","texas":"得克萨斯州","dallas":"达拉斯","houston":"休斯敦","austin":"奥斯汀","virginia":"弗吉尼亚州","ashburn":"阿什本","reston":"雷斯顿","sterling":"斯特灵","georgia":"佐治亚州","atlanta":"亚特兰大","florida":"佛罗里达州","miami":"迈阿密","orlando":"奥兰多","massachusetts":"马萨诸塞州","boston":"波士顿","arizona":"亚利桑那州","phoenix":"菲尼克斯","nevada":"内华达州","lasvegas":"拉斯维加斯","colorado":"科罗拉多州","denver":"丹佛","utah":"犹他州","saltlakecity":"盐湖城","hawaii":"夏威夷州","honolulu":"檀香山","pennsylvania":"宾夕法尼亚州","philadelphia":"费城","ohio":"俄亥俄州","columbus":"哥伦布","missouri":"密苏里州","kansascity":"堪萨斯城","michigan":"密歇根州","detroit":"底特律","northcarolina":"北卡罗来纳州","charlotte":"夏洛特"},
"JP":{"tokyo":"东京","tokyoto":"东京","tokyoprefecture":"东京","osaka":"大阪","osakafu":"大阪","kyoto":"京都","fukuoka":"福冈","kanagawa":"神奈川","yokohama":"横滨","chiba":"千叶","saitama":"埼玉","nagoya":"名古屋","aichi":"爱知","hokkaido":"北海道","sapporo":"札幌","hyogo":"兵库","kobe":"神户","hiroshima":"广岛","okinawa":"冲绳","naha":"那霸","sendai":"仙台","miyagi":"宫城","shizuoka":"静冈","ibaraki":"茨城","nara":"奈良","shinjuku":"新宿","shibuya":"涩谷","minato":"港区","chiyoda":"千代田","koto":"江东区","shinagawa":"品川","ikebukuro":"池袋","chuo":"中央区","taito":"台东区","toshima":"丰岛","nakano":"中野","kawasaki":"川崎"},
"KR":{"seoul":"首尔","seoulteukbyeolsi":"首尔","incheon":"仁川","busan":"釜山","daegu":"大邱","daejeon":"大田","gyeonggido":"京畿道","gyeonggi":"京畿道","suwon":"水原","seongnam":"城南","gangnamgu":"江南区","jeju":"济州"},
"SG":{"singapore":"新加坡","central":"中区","centralregion":"中区","northwest":"西北区","southeast":"东南区","southwest":"西南区","northeast":"东北区","centralsingapore":"中区","northwestsingapore":"西北区","northeastsingapore":"东北区","southeastsingapore":"东南区","southwestsingapore":"西南区","jurongwest":"裕廊西"},
"GB":{"london":"伦敦","cityoflondon":"伦敦市","england":"英格兰","greaterlondon":"大伦敦","manchester":"曼彻斯特","birmingham":"伯明翰","slough":"斯劳","scotland":"苏格兰","edinburgh":"爱丁堡","wales":"威尔士"},
"DE":{"frankfurt":"法兰克福","frankfurtammain":"法兰克福","hesse":"黑森州","hessen":"黑森州","berlin":"柏林","bavaria":"巴伐利亚州","bayern":"巴伐利亚州","munich":"慕尼黑","munchen":"慕尼黑","hamburg":"汉堡","dusseldorf":"杜塞尔多夫","nuremberg":"纽伦堡","nurnberg":"纽伦堡","northrhinewestphalia":"北莱茵-威斯特法伦州"},
"FR":{"paris":"巴黎","iledefrance":"法兰西岛","marseille":"马赛","lyon":"里昂","roubaix":"鲁贝","strasbourg":"斯特拉斯堡"},
"NL":{"amsterdam":"阿姆斯特丹","northholland":"北荷兰省","noordholland":"北荷兰省","southholland":"南荷兰省","rotterdam":"鹿特丹","dronten":"德龙滕"},
"CA":{"ontario":"安大略省","toronto":"多伦多","montreal":"蒙特利尔","quebec":"魁北克","britishcolumbia":"不列颠哥伦比亚省","vancouver":"温哥华","ottawa":"渥太华","calgary":"卡尔加里","alberta":"艾伯塔省"},
"AU":{"newsouthwales":"新南威尔士州","sydney":"悉尼","victoria":"维多利亚州","melbourne":"墨尔本","perth":"珀斯","westernaustralia":"西澳大利亚州","queensland":"昆士兰州","brisbane":"布里斯班"},
"NZ":{"auckland":"奥克兰","wellington":"惠灵顿"},
"IN":{"mumbai":"孟买","maharashtra":"马哈拉施特拉邦","delhi":"德里","newdelhi":"新德里","bengaluru":"班加罗尔","bangalore":"班加罗尔","karnataka":"卡纳塔克邦","chennai":"金奈","hyderabad":"海得拉巴"},
"TH":{"bangkok":"曼谷","phuket":"普吉","chiangmai":"清迈"},
"MY":{"kualalumpur":"吉隆坡","selangor":"雪兰莪","johor":"柔佛","johorbahru":"新山","cyberjaya":"赛城","penang":"槟城"},
"ID":{"jakarta":"雅加达","dkijakarta":"雅加达","westjava":"西爪哇","bali":"巴厘岛","surabaya":"泗水"},
"VN":{"hanoi":"河内","hochiminhcity":"胡志明市","hochiminh":"胡志明市","danang":"岘港"},
"PH":{"manila":"马尼拉","metromanila":"大马尼拉","makati":"马卡蒂","quezoncity":"奎松市"},
"RU":{"moscow":"莫斯科","saintpetersburg":"圣彼得堡","vladivostok":"符拉迪沃斯托克","novosibirsk":"新西伯利亚"},
"IT":{"milan":"米兰","milano":"米兰","lombardy":"伦巴第","rome":"罗马","roma":"罗马"},
"ES":{"madrid":"马德里","barcelona":"巴塞罗那","catalonia":"加泰罗尼亚"},
"BR":{"saopaulo":"圣保罗","riodejaneiro":"里约热内卢"},
"TR":{"istanbul":"伊斯坦布尔","ankara":"安卡拉"},
"SE":{"stockholm":"斯德哥尔摩","stockholmcounty":"斯德哥尔摩省"},
"CH":{"zurich":"苏黎世","geneva":"日内瓦"},
"FI":{"helsinki":"赫尔辛基","uusimaa":"新地区"},
"IE":{"dublin":"都柏林","leinster":"伦斯特"},
"PL":{"warsaw":"华沙","warszawa":"华沙","masovianvoivodeship":"马佐夫舍省"},
"AE":{"dubai":"迪拜","abudhabi":"阿布扎比"},
"IL":{"telaviv":"特拉维夫"},
"AT":{"vienna":"维也纳","wien":"维也纳"},
"ZA":{"johannesburg":"约翰内斯堡","capetown":"开普敦"},
"NO":{"oslo":"奥斯陆"},
"DK":{"copenhagen":"哥本哈根"},
"BE":{"brussels":"布鲁塞尔"},
"MX":{"mexicocity":"墨西哥城"},
"AR":{"buenosaires":"布宜诺斯艾利斯"},
"CZ":{"prague":"布拉格","praha":"布拉格"},
"PT":{"lisbon":"里斯本"},
"IS":{"reykjavik":"雷克雅未克"},
"HU":{"budapest":"布达佩斯"},
"RO":{"bucharest":"布加勒斯特"},
"UA":{"kyiv":"基辅","kiev":"基辅"}
};

// 只有拼音在表中唯一且缺少省份时才允许跨省匹配。
const UNIQUE_CITY = Object.create(null);
for (const cities of Object.values(CN_CITIES)) {
for (const [key,city] of Object.entries(cities)) {
if (key in UNIQUE_CITY && UNIQUE_CITY[key] !== city) UNIQUE_CITY[key] = "";
else UNIQUE_CITY[key] = city;
}
}

function placeKey(s) {
return cleanAreaName(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
.replace(/[\s.‘’'\u002d]/g,"");
}
function placeName(dict,key) {
return dict && Object.prototype.hasOwnProperty.call(dict,key) ? dict[key] : "";
}
const PROVINCE_BY_KEY = Object.create(null);
for(const [en,cn] of Object.entries(CN_PROVINCE_EN)) PROVINCE_BY_KEY[placeKey(en)]=cn;
Object.assign(PROVINCE_BY_KEY,{neimenggu:"内蒙古",neimengol:"内蒙古",sinkiang:"新疆",kwangtung:"广东",heilungkiang:"黑龙江",taiwan:"台湾",hongkong:"香港",macau:"澳门",macao:"澳门"});
function normalizeProvinceCN(value) {
const raw=toSimplified(cleanAreaName(value));
const name=raw.replace(/(?:维吾尔|壮族|回族)?自治区$|特别行政区$|省$/,"");
const key=placeKey(name).replace(/(?:(?:zhuang|hui|uygur|uighur|uyghur)?autonomousregion|(?:zhuangzu|huizu|weiwuer)?zizhiqu|province|sheng|specialadministrativeregion|sar)$/,"");
return PROVINCE_BY_KEY[key] || name;
}
function localCity(raw,province) {
const name=toSimplified(cleanAreaName(raw)).replace(/市$|地区$|自治州$/,"");
const key=placeKey(name);
const dict=province==="台湾"?TW_PLACES:province?CN_CITIES[province]:UNIQUE_CITY;
return placeName(dict,key)||placeName(dict,key.replace(/(?:city|shi)$/,""))||name;
}
function localWorldName(name,code) {
const key=placeKey(name);
const dict=WORLD_PLACES[code];
if(!dict) return name;
const base=code==="JP"?key.replace(/(?:prefecture|ken|shi|ku|fu|city)$/,""):key.replace(/(?:municipality|city|province|region|state)$/,"");
return placeName(dict,key)||placeName(dict,base)||name;
}

const HK_DISTRICTS = {
"kowloon":"九龙","hong kong island":"香港岛","new territories":"新界","central":"中环","causeway bay":"铜锣湾","mong kok":"旺角","tsim sha tsui":"尖沙咀","tseung kwan o":"将军澳","tai kok tsui":"大角咀","shatin":"沙田","fo tan":"火炭","tai wan":"大湾","sheung wan":"上环","cheung sha wan":"长沙湾",
"central and western": "中西区", "central and western district": "中西区",
"eastern": "东区", "eastern district": "东区",
"southern": "南区", "southern district": "南区",
"wan chai": "湾仔", "wan chai district": "湾仔",
"kowloon city": "九龙城", "kowloon city district": "九龙城",
"kwun tong": "观塘", "kwun tong district": "观塘",
"sham shui po": "深水埗", "sham shui po district": "深水埗",
"wong tai sin": "黄大仙", "wong tai sin district": "黄大仙",
"yau tsim mong": "油尖旺", "yau tsim mong district": "油尖旺",
"islands": "离岛", "islands district": "离岛",
"kwai tsing": "葵青", "kwai tsing district": "葵青",
"north": "北区", "north district": "北区",
"sai kung": "西贡", "sai kung district": "西贡",
"sha tin": "沙田", "sha tin district": "沙田",
"tai po": "大埔", "tai po district": "大埔",
"tsuen wan": "荃湾", "tsuen wan district": "荃湾",
"tuen mun": "屯门", "tuen mun district": "屯门",
"yuen long": "元朗", "yuen long district": "元朗"
};

const MO_DISTRICTS = {
"taipa":"氹仔","macau peninsula":"澳门半岛","macao peninsula":"澳门半岛",
"nossa senhora de fatima": "花地玛", "nossa senhora de fátima": "花地玛",
"santo antonio": "圣安多尼", "santo antónio": "圣安多尼",
"sao lazaro": "望德堂", "são lázaro": "望德堂",
"se": "大堂", "sé": "大堂",
"sao lourenco": "风顺堂", "são lourenço": "风顺堂",
"nossa senhora do carmo": "嘉模", "cotai": "路氹", "coloane": "路环"
};

function normalizeSpecialArea(value, code) {
const name = cleanAreaName(value);
if (!name) return "";

if (code === "HK") {
const key = name.toLowerCase();
if (placeName(HK_DISTRICTS,key)) return HK_DISTRICTS[key];
return name.replace(/\s+district$/i, "").replace(/区$/, "");
}
if (code === "MO") {
const key = name.toLowerCase();
if (placeName(MO_DISTRICTS,key)) return MO_DISTRICTS[key];
return name.replace(/\s+(parish|district)$/i, "").replace(/堂区$/, "").replace(/区$/, "");
}
if (code === "TW") {
const base=name.replace(/[\s-]+(county|city|shi|hsien)$/i, "").replace(/[县市]$/, "");
return placeName(TW_PLACES,placeKey(base)) || base;
}
return name;
}

// =====================================
// 16. 多源归属地交叉验证
// 地区数据仅采纳目标 IP 的结果。
// 结合 IPQuery、DB-IP、GeoJS、IPinfo 与已取得的出口信息。
// 每个来源先整理成一条独立记录 {code, country, region, city, isp}；
// 国家代码投票定下国家后，地名只从“国家一致”的记录里按优先级取，
// 不再跨来源拼凑（杜绝 香港 + 臺灣省 这类混合结果）；显示时统一去重
// （杜绝 新加坡 · North West · 新加坡 这类国家名重复）。
// =====================================

// 地区按有效来源数量排序，票数相同时才比较权重总和、最高单项权重。
// ip.sb 的权重为 0，仅在没有其他地区代码时兜底。
function voteCountryCode(records) {
const tally = {};
let fallback = "";
for (const r of records || []) {
const c = String(r?.code || "").trim().toUpperCase();
if (!/^[A-Z]{2}$/.test(c)) continue;
const w = typeof r.weight === "number"? r.weight: 1;
if (w <= 0) {
if (!fallback) fallback = c;
continue;
}
if (!tally[c]) tally[c] = { count: 0, score: 0, best: 0, bestPrio: 99 };
tally[c].count += 1;
tally[c].score += w;
if (w > tally[c].best) tally[c].best = w;
const prio = typeof r.prio === "number" ? r.prio : 99;
if (prio < tally[c].bestPrio) tally[c].bestPrio = prio;
}
const sorted = Object.entries(tally).sort((a, b) =>
b[1].count - a[1].count || b[1].score - a[1].score || b[1].best - a[1].best || a[1].bestPrio - b[1].bestPrio);
return sorted.length ? sorted[0][0] : fallback;
}

// 繁体 -> 简体（地名常用字）：部分来源对港澳台及海外地区返回繁体名
// （如 臺北 / 桃園 / 觀塘），显示前统一转简体。
const TRAD_TO_SIMP = {
"縱":"纵", "連":"连", "蘇":"苏", "陝":"陕", "肅":"肃", "貢":"贡", "漢":"汉", "陸":"陆", "濟":"济", "濰":"潍",
"蕪":"芜", "綿":"绵", "蘭":"兰", "堅":"坚", "彎":"弯", "貓":"猫", "貿":"贸", "寬":"宽", "長":"长", "溫":"温",
"錫":"锡", "鹹":"咸", "瀘":"泸", "倉":"仓", "濱":"滨", "瀾":"澜", "鄉":"乡", "營":"营", "徵":"征", "萬":"万",
"鹼":"碱", "紐":"纽", "濃":"浓", "類":"类", "繼":"继", "貴":"贵", "壯":"壮", "維":"维", "鳴":"鸣", "雜":"杂",
"門":"门", "慮":"虑", "歸":"归", "灣":"湾", "臺":"台", "廣":"广", "東":"东", "區":"区", "縣":"县", "鎮":"镇",
"島":"岛", "嶼":"屿", "龍":"龙", "鳳":"凤", "馬":"马", "雲":"云", "蓮":"莲", "園":"园", "義":"义", "橋":"桥",
"頭":"头", "圍":"围", "溝":"沟", "漁":"渔", "興":"兴", "榮":"荣", "華":"华", "豐":"丰", "樂":"乐", "寶":"宝",
"樹":"树", "葉":"叶", "蘆":"芦", "崙":"仑", "嶺":"岭", "岡":"冈", "場":"场", "廠":"厂", "廟":"庙", "宮":"宫",
"澤":"泽", "潤":"润", "滬":"沪", "慶":"庆", "壽":"寿", "強":"强", "寧":"宁", "龜":"龟", "鹽":"盐", "鐵":"铁",
"銅":"铜", "銀":"银", "錦":"锦", "鏡":"镜", "鐘":"钟", "關":"关", "陽":"阳", "陰":"阴", "陳":"陈", "鄭":"郑",
"劉":"刘", "楊":"杨", "黃":"黄", "蕭":"萧", "賴":"赖", "謝":"谢", "鍾":"钟", "盧":"卢", "顏":"颜", "許":"许",
"鄧":"邓", "馮":"冯", "於":"于", "餘":"余", "單":"单", "雙":"双", "壢":"坜", "楓":"枫", "機":"机", "國":"国",
"際":"际", "學":"学", "醫":"医", "館":"馆", "廳":"厅", "處":"处", "線":"线", "號":"号", "樓":"楼", "層":"层",
"棟":"栋", "鄰":"邻", "愛":"爱", "恆":"恒", "舊":"旧", "遠":"远", "內":"内", "圓":"圆", "後":"后", "魚":"鱼",
"鳥":"鸟", "鷹":"鹰", "鶴":"鹤", "鴨":"鸭", "鵝":"鹅", "雞":"鸡", "豬":"猪", "貝":"贝", "蝦":"虾", "蠔":"蚝",
"鑽":"钻", "麗":"丽", "觀":"观", "賞":"赏", "遊":"游", "舖":"铺", "礦":"矿", "電":"电", "燈":"灯", "車":"车",
"飛":"飞", "風":"风", "霧":"雾", "峽":"峡", "灘":"滩", "碼":"码", "徑":"径", "莊":"庄", "將":"将", "軍":"军",
"調":"调", "顯":"显", "烏":"乌", "環":"环", "來":"来", "亞":"亚", "檳":"槟", "靂":"雳", "繩":"绳", "韓":"韩",
"圖":"图", "書":"书", "體":"体", "運":"运", "動":"动", "購":"购", "業":"业", "農":"农", "聽":"听", "濤":"涛",
"鰂":"鲗", "廈":"厦", "匯":"汇", "瀋":"沈", "魯":"鲁", "遼":"辽", "盤":"盘", "鋼":"钢", "順":"顺", "蓋":"盖",
"綏":"绥", "啟":"启", "瓊":"琼", "瑪":"玛", "爾":"尔", "齊":"齐", "澀":"涩", "澁":"涩", "無":"无", "資":"资",
"達":"达", "涼":"凉", "邊":"边", "婁":"娄", "潁":"颍", "響":"响", "棗":"枣", "滄":"沧", "壩":"坝", "臨":"临",
"斷":"断", "張":"张", "鎖":"锁", "劃":"划", "靈":"灵", "靜":"静", "滅":"灭", "瑣":"琐", "騰":"腾", "檯":"台",
"曉":"晓"
};

function toSimplified(s) {
if (!s || typeof s !== "string") return s || "";
let out = "";
for (const ch of s) out += TRAD_TO_SIMP[ch] || ch;
return out;
}

function sanitizeAreaName(value) {
let s = cleanAreaName(value);
if (!s) return "";
// 个别数据库返回“臺灣省 or 台灣省”这类双语并列值，只取第一种写法
if (s.includes(" or ")) s = s.split(" or ")[0].trim();
return toSimplified(s);
}

// 各来源整理成统一记录；prio 越小优先级越高。
// 兜底记录自带 prio（数据库服务排在 IPinfo 等额外查询之后）。
function buildGeoRecords(extras, fallbacks) {
const records = [];
for (const f of fallbacks || []) {
if (!f) continue;
records.push({
code: String(f.countryCode || EN_NAME_TO_CODE[cleanAreaName(f.country).toLowerCase()] || "").toUpperCase(),
country: f.country || "",
region: f.region || "",
city: f.city || "",
isp: f.isp || "",
prio: typeof f.prio === "number"? f.prio: 1,
weight: typeof f.w === "number"? f.w: 1
});
}
for (const r of extras || []) {
if (r) records.push(r);
}
return records;
}


// 离线简体地区名，基于 Intl.DisplayNames (zh-CN)。
const GEO_COUNTRY_NAMES = {
"AC":"阿森松岛",
"AD":"安道尔",
"AE":"阿拉伯联合酋长国",
"AF":"阿富汗",
"AG":"安提瓜和巴布达",
"AI":"安圭拉",
"AL":"阿尔巴尼亚",
"AM":"亚美尼亚",
"AN":"库拉索",
"AO":"安哥拉",
"AQ":"南极洲",
"AR":"阿根廷",
"AS":"美属萨摩亚",
"AT":"奥地利",
"AU":"澳大利亚",
"AW":"阿鲁巴",
"AX":"奥兰群岛",
"AZ":"阿塞拜疆",
"BA":"波斯尼亚和黑塞哥维那",
"BB":"巴巴多斯",
"BD":"孟加拉国",
"BE":"比利时",
"BF":"布基纳法索",
"BG":"保加利亚",
"BH":"巴林",
"BI":"布隆迪",
"BJ":"贝宁",
"BL":"圣巴泰勒米",
"BM":"百慕大",
"BN":"文莱",
"BO":"玻利维亚",
"BQ":"荷属加勒比区",
"BR":"巴西",
"BS":"巴哈马",
"BT":"不丹",
"BU":"缅甸",
"BV":"布韦岛",
"BW":"博茨瓦纳",
"BY":"白俄罗斯",
"BZ":"伯利兹",
"CA":"加拿大",
"CC":"科科斯（基林）群岛",
"CD":"刚果（金）",
"CF":"中非共和国",
"CG":"刚果（布）",
"CH":"瑞士",
"CI":"科特迪瓦",
"CK":"库克群岛",
"CL":"智利",
"CM":"喀麦隆",
"CN":"中国",
"CO":"哥伦比亚",
"CP":"克利珀顿岛",
"CQ":"萨克岛",
"CR":"哥斯达黎加",
"CS":"塞尔维亚",
"CU":"古巴",
"CV":"佛得角",
"CW":"库拉索",
"CX":"圣诞岛",
"CY":"塞浦路斯",
"CZ":"捷克",
"DD":"德国",
"DE":"德国",
"DG":"迪戈加西亚岛",
"DJ":"吉布提",
"DK":"丹麦",
"DM":"多米尼克",
"DO":"多米尼加共和国",
"DY":"贝宁",
"DZ":"阿尔及利亚",
"EA":"休达及梅利利亚",
"EC":"厄瓜多尔",
"EE":"爱沙尼亚",
"EG":"埃及",
"EH":"西撒哈拉",
"ER":"厄立特里亚",
"ES":"西班牙",
"ET":"埃塞俄比亚",
"EU":"欧盟",
"EZ":"欧元区",
"FI":"芬兰",
"FJ":"斐济",
"FK":"福克兰群岛",
"FM":"密克罗尼西亚",
"FO":"法罗群岛",
"FR":"法国",
"FX":"法国",
"GA":"加蓬",
"GB":"英国",
"GD":"格林纳达",
"GE":"格鲁吉亚",
"GF":"法属圭亚那",
"GG":"根西岛",
"GH":"加纳",
"GI":"直布罗陀",
"GL":"格陵兰",
"GM":"冈比亚",
"GN":"几内亚",
"GP":"瓜德罗普",
"GQ":"赤道几内亚",
"GR":"希腊",
"GS":"南乔治亚和南桑威奇群岛",
"GT":"危地马拉",
"GU":"关岛",
"GW":"几内亚比绍",
"GY":"圭亚那",
"HK":"香港",
"HM":"赫德岛和麦克唐纳群岛",
"HN":"洪都拉斯",
"HR":"克罗地亚",
"HT":"海地",
"HU":"匈牙利",
"HV":"布基纳法索",
"IC":"加纳利群岛",
"ID":"印度尼西亚",
"IE":"爱尔兰",
"IL":"以色列",
"IM":"马恩岛",
"IN":"印度",
"IO":"英属印度洋领地",
"IQ":"伊拉克",
"IR":"伊朗",
"IS":"冰岛",
"IT":"意大利",
"JE":"泽西岛",
"JM":"牙买加",
"JO":"约旦",
"JP":"日本",
"KE":"肯尼亚",
"KG":"吉尔吉斯斯坦",
"KH":"柬埔寨",
"KI":"基里巴斯",
"KM":"科摩罗",
"KN":"圣基茨和尼维斯",
"KP":"朝鲜",
"KR":"韩国",
"KW":"科威特",
"KY":"开曼群岛",
"KZ":"哈萨克斯坦",
"LA":"老挝",
"LB":"黎巴嫩",
"LC":"圣卢西亚",
"LI":"列支敦士登",
"LK":"斯里兰卡",
"LR":"利比里亚",
"LS":"莱索托",
"LT":"立陶宛",
"LU":"卢森堡",
"LV":"拉脱维亚",
"LY":"利比亚",
"MA":"摩洛哥",
"MC":"摩纳哥",
"MD":"摩尔多瓦",
"ME":"黑山",
"MF":"法属圣马丁",
"MG":"马达加斯加",
"MH":"马绍尔群岛",
"MK":"北马其顿",
"ML":"马里",
"MM":"缅甸",
"MN":"蒙古",
"MO":"澳门",
"MP":"北马里亚纳群岛",
"MQ":"马提尼克",
"MR":"毛里塔尼亚",
"MS":"蒙特塞拉特",
"MT":"马耳他",
"MU":"毛里求斯",
"MV":"马尔代夫",
"MW":"马拉维",
"MX":"墨西哥",
"MY":"马来西亚",
"MZ":"莫桑比克",
"NA":"纳米比亚",
"NC":"新喀里多尼亚",
"NE":"尼日尔",
"NF":"诺福克岛",
"NG":"尼日利亚",
"NH":"瓦努阿图",
"NI":"尼加拉瓜",
"NL":"荷兰",
"NO":"挪威",
"NP":"尼泊尔",
"NR":"瑙鲁",
"NU":"纽埃",
"NZ":"新西兰",
"OM":"阿曼",
"PA":"巴拿马",
"PE":"秘鲁",
"PF":"法属波利尼西亚",
"PG":"巴布亚新几内亚",
"PH":"菲律宾",
"PK":"巴基斯坦",
"PL":"波兰",
"PM":"圣皮埃尔和密克隆群岛",
"PN":"皮特凯恩群岛",
"PR":"波多黎各",
"PS":"巴勒斯坦领土",
"PT":"葡萄牙",
"PW":"帕劳",
"PY":"巴拉圭",
"QA":"卡塔尔",
"QO":"大洋洲边远群岛",
"RE":"留尼汪",
"RH":"津巴布韦",
"RO":"罗马尼亚",
"RS":"塞尔维亚",
"RU":"俄罗斯",
"RW":"卢旺达",
"SA":"沙特阿拉伯",
"SB":"所罗门群岛",
"SC":"塞舌尔",
"SD":"苏丹",
"SE":"瑞典",
"SG":"新加坡",
"SH":"圣赫勒拿",
"SI":"斯洛文尼亚",
"SJ":"斯瓦尔巴和扬马延",
"SK":"斯洛伐克",
"SL":"塞拉利昂",
"SM":"圣马力诺",
"SN":"塞内加尔",
"SO":"索马里",
"SR":"苏里南",
"SS":"南苏丹",
"ST":"圣多美和普林西比",
"SU":"俄罗斯",
"SV":"萨尔瓦多",
"SX":"荷属圣马丁",
"SY":"叙利亚",
"SZ":"斯威士兰",
"TA":"特里斯坦-达库尼亚群岛",
"TC":"特克斯和凯科斯群岛",
"TD":"乍得",
"TF":"法属南部领地",
"TG":"多哥",
"TH":"泰国",
"TJ":"塔吉克斯坦",
"TK":"托克劳",
"TL":"东帝汶",
"TM":"土库曼斯坦",
"TN":"突尼斯",
"TO":"汤加",
"TP":"东帝汶",
"TR":"土耳其",
"TT":"特立尼达和多巴哥",
"TV":"图瓦卢",
"TW":"台湾",
"TZ":"坦桑尼亚",
"UA":"乌克兰",
"UG":"乌干达",
"UK":"英国",
"UM":"美国本土外小岛屿",
"UN":"联合国",
"US":"美国",
"UY":"乌拉圭",
"UZ":"乌兹别克斯坦",
"VA":"梵蒂冈",
"VC":"圣文森特和格林纳丁斯",
"VD":"越南",
"VE":"委内瑞拉",
"VG":"英属维尔京群岛",
"VI":"美属维尔京群岛",
"VN":"越南",
"VU":"瓦努阿图",
"WF":"瓦利斯和富图纳",
"WS":"萨摩亚",
"XK":"科索沃",
"YD":"也门",
"YE":"也门",
"YT":"马约特",
"YU":"塞尔维亚",
"ZA":"南非",
"ZM":"赞比亚",
"ZR":"刚果（金）",
"ZW":"津巴布韦"
};

// 同一国家的其他语言写法（用于识别“城市名其实就是国家名”的重复）
const GEO_COUNTRY_ALIASES = {
CN: ["china"], HK: ["hong kong"], MO: ["macau", "macao"], TW: ["taiwan"],
SG: ["singapore"], JP: ["japan"], KR: ["south korea", "korea", "republic of korea"],
US: ["united states", "united states of america", "usa"],
GB: ["united kingdom", "uk", "great britain"], DE: ["germany"], FR: ["france"],
AU: ["australia"], CA: ["canada"], NL: ["netherlands", "holland"],
CH: ["switzerland"], IT: ["italy"], ES: ["spain"], RU: ["russia", "russian federation"],
IN: ["india"], TH: ["thailand"], VN: ["vietnam"], MY: ["malaysia"],
ID: ["indonesia"], PH: ["philippines"], TR: ["turkey", "türkiye"]
};

// 兼容缺少国家代码的英文国家名。
const EN_NAME_TO_CODE = Object.assign(Object.create(null), {
"ascension island":"SH",
"andorra":"AD",
"united arab emirates":"AE",
"afghanistan":"AF",
"antigua & barbuda":"AG",
"anguilla":"AI",
"albania":"AL",
"armenia":"AM",
"curaçao":"CW",
"angola":"AO",
"antarctica":"AQ",
"argentina":"AR",
"american samoa":"AS",
"austria":"AT",
"australia":"AU",
"aruba":"AW",
"åland islands":"AX",
"azerbaijan":"AZ",
"bosnia & herzegovina":"BA",
"barbados":"BB",
"bangladesh":"BD",
"belgium":"BE",
"burkina faso":"BF",
"bulgaria":"BG",
"bahrain":"BH",
"burundi":"BI",
"benin":"DY",
"st. barthélemy":"BL",
"bermuda":"BM",
"brunei":"BN",
"bolivia":"BO",
"caribbean netherlands":"BQ",
"brazil":"BR",
"bahamas":"BS",
"bhutan":"BT",
"myanmar (burma)":"MM",
"bouvet island":"BV",
"botswana":"BW",
"belarus":"BY",
"belize":"BZ",
"canada":"CA",
"cocos (keeling) islands":"CC",
"congo - kinshasa":"CD",
"central african republic":"CF",
"congo - brazzaville":"CG",
"switzerland":"CH",
"côte d’ivoire":"CI",
"cook islands":"CK",
"chile":"CL",
"cameroon":"CM",
"china":"CN",
"colombia":"CO",
"clipperton island":"CP",
"sark":"GG",
"costa rica":"CR",
"serbia":"RS",
"cuba":"CU",
"cape verde":"CV",
"christmas island":"CX",
"cyprus":"CY",
"czechia":"CZ",
"germany":"DE",
"diego garcia":"IO",
"djibouti":"DJ",
"denmark":"DK",
"dominica":"DM",
"dominican republic":"DO",
"algeria":"DZ",
"ceuta & melilla":"ES",
"ecuador":"EC",
"estonia":"EE",
"egypt":"EG",
"western sahara":"EH",
"eritrea":"ER",
"spain":"ES",
"ethiopia":"ET",
"european union":"EU",
"eurozone":"EZ",
"finland":"FI",
"fiji":"FJ",
"falkland islands":"FK",
"micronesia":"FM",
"faroe islands":"FO",
"france":"FR",
"gabon":"GA",
"united kingdom":"UK",
"grenada":"GD",
"georgia":"GE",
"french guiana":"GF",
"guernsey":"GG",
"ghana":"GH",
"gibraltar":"GI",
"greenland":"GL",
"gambia":"GM",
"guinea":"GN",
"guadeloupe":"GP",
"equatorial guinea":"GQ",
"greece":"GR",
"south georgia & south sandwich islands":"GS",
"guatemala":"GT",
"guam":"GU",
"guinea-bissau":"GW",
"guyana":"GY",
"hong kong sar china":"HK",
"heard & mcdonald islands":"HM",
"honduras":"HN",
"croatia":"HR",
"haiti":"HT",
"hungary":"HU",
"canary islands":"ES",
"indonesia":"ID",
"ireland":"IE",
"israel":"IL",
"isle of man":"IM",
"india":"IN",
"british indian ocean territory":"IO",
"iraq":"IQ",
"iran":"IR",
"iceland":"IS",
"italy":"IT",
"jersey":"JE",
"jamaica":"JM",
"jordan":"JO",
"japan":"JP",
"kenya":"KE",
"kyrgyzstan":"KG",
"cambodia":"KH",
"kiribati":"KI",
"comoros":"KM",
"st. kitts & nevis":"KN",
"north korea":"KP",
"south korea":"KR",
"kuwait":"KW",
"cayman islands":"KY",
"kazakhstan":"KZ",
"laos":"LA",
"lebanon":"LB",
"st. lucia":"LC",
"liechtenstein":"LI",
"sri lanka":"LK",
"liberia":"LR",
"lesotho":"LS",
"lithuania":"LT",
"luxembourg":"LU",
"latvia":"LV",
"libya":"LY",
"morocco":"MA",
"monaco":"MC",
"moldova":"MD",
"montenegro":"ME",
"st. martin":"MF",
"madagascar":"MG",
"marshall islands":"MH",
"north macedonia":"MK",
"mali":"ML",
"mongolia":"MN",
"macao sar china":"MO",
"northern mariana islands":"MP",
"martinique":"MQ",
"mauritania":"MR",
"montserrat":"MS",
"malta":"MT",
"mauritius":"MU",
"maldives":"MV",
"malawi":"MW",
"mexico":"MX",
"malaysia":"MY",
"mozambique":"MZ",
"namibia":"NA",
"new caledonia":"NC",
"niger":"NE",
"norfolk island":"NF",
"nigeria":"NG",
"vanuatu":"VU",
"nicaragua":"NI",
"netherlands":"NL",
"norway":"NO",
"nepal":"NP",
"nauru":"NR",
"niue":"NU",
"new zealand":"NZ",
"oman":"OM",
"panama":"PA",
"peru":"PE",
"french polynesia":"PF",
"papua new guinea":"PG",
"philippines":"PH",
"pakistan":"PK",
"poland":"PL",
"st. pierre & miquelon":"PM",
"pitcairn islands":"PN",
"puerto rico":"PR",
"palestinian territories":"PS",
"portugal":"PT",
"palau":"PW",
"paraguay":"PY",
"qatar":"QA",
"outlying oceania":"QO",
"réunion":"RE",
"zimbabwe":"ZW",
"romania":"RO",
"russia":"RU",
"rwanda":"RW",
"saudi arabia":"SA",
"solomon islands":"SB",
"seychelles":"SC",
"sudan":"SD",
"sweden":"SE",
"singapore":"SG",
"st. helena":"SH",
"slovenia":"SI",
"svalbard & jan mayen":"SJ",
"slovakia":"SK",
"sierra leone":"SL",
"san marino":"SM",
"senegal":"SN",
"somalia":"SO",
"suriname":"SR",
"south sudan":"SS",
"são tomé & príncipe":"ST",
"el salvador":"SV",
"sint maarten":"SX",
"syria":"SY",
"eswatini":"SZ",
"tristan da cunha":"TA",
"turks & caicos islands":"TC",
"chad":"TD",
"french southern territories":"TF",
"togo":"TG",
"thailand":"TH",
"tajikistan":"TJ",
"tokelau":"TK",
"timor-leste":"TL",
"turkmenistan":"TM",
"tunisia":"TN",
"tonga":"TO",
"türkiye":"TR",
"trinidad & tobago":"TT",
"tuvalu":"TV",
"taiwan":"TW",
"tanzania":"TZ",
"ukraine":"UA",
"uganda":"UG",
"u.s. outlying islands":"UM",
"united nations":"UN",
"united states":"US",
"uruguay":"UY",
"uzbekistan":"UZ",
"vatican city":"VA",
"st. vincent & grenadines":"VC",
"vietnam":"VN",
"venezuela":"VE",
"british virgin islands":"VG",
"u.s. virgin islands":"VI",
"wallis & futuna":"WF",
"samoa":"WS",
"kosovo":"XK",
"yemen":"YE",
"mayotte":"YT",
"south africa":"ZA",
"zambia":"ZM"
});
for (const [code, names] of Object.entries(GEO_COUNTRY_ALIASES)) {
for (const n of names) EN_NAME_TO_CODE[n] = code;
}
Object.assign(EN_NAME_TO_CODE, {
serbia: "RS", "congo - kinshasa": "CD", "timor-leste": "TL", "macao sar china":"MO",
china: "CN", "hong kong": "HK", taiwan: "TW", singapore: "SG", japan: "JP",
"south korea": "KR", "united states": "US", "united kingdom": "GB"
});

// 地理缓存默认关闭（每轮实时查）；cache=1 开启按 IP 缓存 6 小时。
// 缓存只存归一后的结果，不存原始响应。
const GEO_CACHE_TTL = 6 * 3600 * 1000;
function geoCacheKey(ip, light) {
return "ipd_geo_v1_" + (light ? "light_" : "") + ip;
}
function readGeoCache(ip, light) {
if (args.cache !== "1" || typeof $persistentStore === "undefined") return null;
try {
const raw = $persistentStore.read(geoCacheKey(ip, light));
if (!raw) return null;
const entry = JSON.parse(raw);
if (!entry || !entry.geo || Date.now() - entry.t > GEO_CACHE_TTL) return null;
return entry.geo;
} catch (e) { return null; }
}
function writeGeoCache(ip, light, geo) {
if (args.cache !== "1" || typeof $persistentStore === "undefined" || !geo) return;
try {
$persistentStore.write(JSON.stringify({ t: Date.now(), geo: geo }), geoCacheKey(ip, light));
} catch (e) {}
}

async function getGeo(ip, fallbackGeos, opts) {
const light = !!(opts && opts.light);
ip = normalizeIP(ip);
if (!ip || isPrivateOrLoopbackIP(ip) || (light && args.entrance_geo === "0")) return null;
const cachedGeo = readGeoCache(ip, light);
if (cachedGeo) return cachedGeo;
const fallbacks = (fallbackGeos || []).filter(Boolean);

const noGeo = Promise.resolve(null);
// IPinfo 是这几家里相对最靠谱的商业库，默认每轮都查并与其它来源并发；
// 匿名配额有限，被限流时返回 null 自动降级。ipinfo=0 关闭，
// ipinfo_token=xxx 填自己的 token 提高配额。入口轻量查询不查它。
const infoURL = CFG.ipinfo + encodeURIComponent(ip) + "/json" +
(IPINFO_TOKEN ? "?token=" + encodeURIComponent(IPINFO_TOKEN) : "");
const [ipqRaw, dbiRaw, gjsRaw, infoRaw, locRaw] = await Promise.all([
getJSON(CFG.ipQuery + encodeURIComponent(ip), undefined, 3.5),
getJSON(CFG.dbip + encodeURIComponent(ip), undefined, 3.5),
getJSON(CFG.geojs + encodeURIComponent(ip) + ".json", undefined, 3.5),
!light && args.ipinfo !== "0" ? getJSON(infoURL, undefined, 3.5) : noGeo,
light ? noGeo : getJSON(CFG.iplocate + encodeURIComponent(ip), undefined, 3.5)
]);
// 防止跨地址拼接。
const same = value => normalizeIP(value) === ip;
const ipq = same(ipqRaw?.ip) ? ipqRaw : null;
const info = same(infoRaw?.ip) ? infoRaw : null;
const dbi = same(dbiRaw?.ipAddress) ? dbiRaw : null;
const gjs = same(gjsRaw?.ip) ? gjsRaw : null;
const loc = same(locRaw?.ip) ? locRaw : null;
const extras = [
ipq?.location?.country_code
? {
code: String(ipq.location.country_code).toUpperCase(),
country: ipq.location.country || "",
region: ipq.location.state || "",
city: ipq.location.city || "",
isp: ipq.isp?.isp || ipq.isp?.org || "",
prio: 3,
weight: 1
}
: null,
dbi?.countryCode
? {
code: String(dbi.countryCode).toUpperCase(),
country: dbi.countryName || "",
region: dbi.stateProv || "",
city: dbi.city || "",
isp: "",
prio: 5,
weight: 1
}
: null,
gjs?.country_code
? {
code: String(gjs.country_code).toUpperCase(),
country: gjs.country || "",
region: gjs.region || "",
city: gjs.city || "",
isp: gjs.organization_name || "",
prio: 6,
weight: 1
}
: null,
info?.country
? {
code: String(info.country).toUpperCase(),
country: "",
region: info.region || "",
city: info.city || "",
isp: String(info.org || "").replace(/^AS\d+\s+/i, ""),
prio: 2,
weight: 1
}
: null,
loc?.country_code
? {
code: String(loc.country_code).toUpperCase(),
country: loc.country || "",
region: loc.subdivision || "",
city: loc.city || "",
isp: loc.company?.name || loc.asn?.name || "",
prio: 4,
weight: 1
}
: null
];

const records = buildGeoRecords(extras, fallbacks);
if (!records.length) return null;

// 地区按代码投票，避免中英文字符串对不上。
const countryCode = voteCountryCode(records);

// 一致性过滤：地名只取国家代码与胜出代码相同的记录；
// 没有代码的记录仅在无一致记录时兜底，再不行才用全部记录。
let consistent = records.filter(r => r.code && r.code === countryCode);
if (!consistent.length) consistent = records.filter(r =>!r.code);
if (!consistent.length) consistent = records.slice();
consistent.sort((x, y) => x.prio - y.prio);

const country =
GEO_COUNTRY_NAMES[countryCode] ||
sanitizeAreaName((consistent.find(r => r.country) || {}).country || "") ||
countryCode;

const pickField = field => {
for (const record of consistent) {
const value = sanitizeAreaName(record[field]);
if (value) return value;
}
return "";
};

const regionRaw = pickField("region");
const cityRaw = pickField("city");
const isp = pickField("isp") || "未知";

const asnMatch = String(loc?.asn?.asn || ipq?.isp?.asn || info?.org || "")
.match(/(?:^|\b)AS(\d+)\b/i);
const flags = {
mobile: parseBooleanFlag(ipq?.risk?.is_mobile),
proxy: parseBooleanFlag(ipq?.risk?.is_proxy) === true ||
parseBooleanFlag(loc?.privacy?.is_proxy) === true ? true : parseBooleanFlag(ipq?.risk?.is_proxy),
vpn: parseBooleanFlag(loc?.privacy?.is_vpn),
// asn.type / company.type 是 ASN 与公司层面的分类，不证明这个 IP 是机房，
// 不进机房票数；机房只数 IP 层面的标志。
hostingVotes: (parseBooleanFlag(ipq?.risk?.is_datacenter) === true ? 1 : 0) +
(parseBooleanFlag(loc?.privacy?.is_hosting) === true ? 1 : 0),
// company 域名落在 IPXO = 租赁段。company.type 本身仍不进机房票。
lease: /(^|\.)(ipxo|scaleit)\.com$/i.test(String(loc?.company?.domain || "")),
asn: asnMatch ? asnMatch[1] : ""
};

const finishGeo = geo => { writeGeoCache(ip, light, geo); return geo; };

// ---- 中国 ----
if (countryCode === "CN") {
const municipality = getMunicipality(regionRaw) || (!regionRaw && getMunicipality(cityRaw));
if (municipality) {
// 直辖市：只显示直辖市本身
return finishGeo({ country: "中国", countryCode, province: municipality, city: municipality, area: "", isp, flags});
}
// 其他：省份 + 城市
const province = normalizeProvinceCN(regionRaw);
const compatible = consistent.filter(r => !r.region || normalizeProvinceCN(r.region) === province);
let city = localCity((compatible.find(r => cleanAreaName(r.city)) || {}).city,province);
if (city && province && city === province) city = ""; // 省会同名等去重
return finishGeo({ country: "中国", countryCode, province, city, area: "", isp, flags});
}

// ---- 香港 / 澳门 / 台湾：地区名 + 下辖地区 ----
if (countryCode === "HK" || countryCode === "MO" || countryCode === "TW") {
const generics = {
HK: ["hong kong", "hong kong sar", "hong kong special administrative region", "香港", "香港特别行政区", "香港特別行政區"],
MO: ["macau", "macao", "macao sar", "澳门", "澳門", "澳门特别行政区", "澳門特別行政區"],
TW: ["taiwan", "taiwan province", "taiwan province of china", "台湾", "台灣", "台湾省", "臺灣省"]
}[countryCode];

// 台湾优先取城市（台北/新北等本身就是下辖市），港澳优先取地区
const ordered = countryCode === "TW"? [cityRaw, regionRaw]: [regionRaw, cityRaw];
let area = "";
for (const cand of ordered) {
if (cand &&!generics.includes(cand.toLowerCase())) {
const candidate = normalizeSpecialArea(cand, countryCode);
if (!area) area = candidate;
if (/[\u3400-\u9fff]/.test(candidate)) { area = candidate; break; }
}
}
return finishGeo({ country: GEO_COUNTRY_NAMES[countryCode], countryCode, province: "", city: "", area, isp, flags});
}

// ---- 其他国家：国家 + 州/省 + 城市（重复项在 formatLocation 统一去掉） ----
return finishGeo({
country: country || countryCode,
countryCode,
province: regionRaw,
city: cityRaw,
area: "",
isp,
flags
});
}

function formatLocation(geo) {
if (!geo) return "未知";

const code = geo.countryCode || "";
const aliases = new Set(
[geo.country, ...(GEO_COUNTRY_ALIASES[code] || [])]
.filter(Boolean)
.map(s => String(s).toLowerCase())
);
const parts = [];
const pushPart = value => {
const raw = toSimplified(cleanAreaName(value));
const s = parts.length ? localWorldName(raw,code) : raw;
if (!s) return;
const lower = s.toLowerCase();
if (parts.some(p => p.toLowerCase() === lower)) return; // 与已显示部分完全重复
if (parts.length && (aliases.has(lower) || EN_NAME_TO_CODE[lower] === code)) return; // 国家名又以地区/城市形式重复出现
parts.push(s);
};

pushPart(geo.country);
if (code === "CN") {
pushPart(geo.province);
if (geo.city && geo.city!== geo.province) pushPart(geo.city);
} else if (code === "HK" || code === "MO" || code === "TW") {
pushPart(geo.area);
} else {
pushPart(geo.province);
pushPart(geo.city);
}

return parts.join(" · ") || "未知";
}

// =====================================
// 17. 入口 IP 识别（基线快照剔除上一轮记录，只对本轮新增代理请求投票）
// =====================================

function cleanRemoteIP(value) {
if (!value || typeof value!== "string") return null;

let ip = value.replace(/\s*\(Proxy\)\s*/gi, "").trim();

if (ip.startsWith("[")) {
const match = ip.match(/^\[([^\]]+)\](?::\d+)?$/);
if (!match) return null;
ip = match[1];
} else {
const match = ip.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
if (match) ip = match[1];
}

const normalized = normalizeIP(ip);
if (!normalized || isPrivateOrLoopbackIP(normalized)) return null;
return normalized;
}

const HTTPAPI_CACHE = {};
function httpAPIGet(path, body) {
// 无 body 的本地状态接口在本轮内不会变（策略组/节点清单/测试结果），
// 缓存 Promise，避免节点解析链每一跳都重复拉全量数据（主要延迟来源之一）
// 只缓存策略类接口；/v1/requests/* 是实时数据，绝不能缓存
const cacheable = !body && (path.startsWith("/v1/policies") || path === "/v1/policy_groups" || path === "/v1/policy_groups/test_results");
if (cacheable && HTTPAPI_CACHE[path]) return HTTPAPI_CACHE[path];
const pr = httpAPIGetRaw(path, body);
if (cacheable) HTTPAPI_CACHE[path] = pr;
return pr;
}
function httpAPIGetRaw(path, body) {
return new Promise(resolve => {
if (typeof $httpAPI !== "function") {
resolve(null);
return;
}
try {
$httpAPI("GET", path, body || null, result => {
resolve(result || null);
});
} catch (e) {
resolve(null);
}
});
}

function queryRecentRequests() {
return httpAPIGet("/v1/requests/recent").then(result =>
Array.isArray(result?.requests) ? result.requests : []
);
}

// 只匹配本轮出口探测服务。
const OUTBOUND_PROBE_PATTERN = /^https:\/\/(?:my\.ippure\.com\/v1\/info|1\.1\.1\.1\/cdn-cgi\/trace|api-ipv4\.ip\.sb\/geoip|api\.ipify\.org(?:\?|$)|ipv4\.icanhazip\.com\/|checkip\.amazonaws\.com\/|v4\.ident\.me\/)/i;

function requestSignature(item) {
return [
item?.id ?? item?.requestId ?? "",
item?.URL || "",
item?.remoteAddress || "",
item?.startDate ?? item?.startTime ?? item?.date ?? item?.time ?? ""
].join("|");
}

function buildBaselineCounts(requests) {
const counts = {};
for (const item of requests || []) {
if (!OUTBOUND_PROBE_PATTERN.test(item?.URL || "")) continue;
const remote = item?.remoteAddress || "";
if (!/\(Proxy\)/i.test(remote)) continue;
const sig = requestSignature(item);
counts[sig] = (counts[sig] || 0) + 1;
}
return counts;
}

async function snapshotEntranceBaseline() {
try {
return buildBaselineCounts(await queryRecentRequests());
} catch (e) {
return {};
}
}

// 从一条请求记录里深挖所有可能表示“实际使用策略”的字段：
// policyName / policy / finalPolicy 等直接字段优先，其余递归扫描键名带
// policy / proxy / node 的字符串值（包括嵌套的策略组决策链）。
function collectPolicyStrings(node, out, depth) {
if (!node || depth > 4 || typeof node !== "object") return;
if (Array.isArray(node)) {
node.forEach(n => collectPolicyStrings(n, out, depth + 1));
return;
}
for (const key of Object.keys(node)) {
const v = node[key];
if (typeof v === "string" && /policy|proxy|node/i.test(key)) out.push(v);
else if (v && typeof v === "object") collectPolicyStrings(v, out, depth + 1);
}
}

// 主字段（Surge 自己标注的 policyName 等）与深挖字段（决策链/中转链里的名字）分开：
// 主字段才是这条请求实际用的策略，深挖到的名字可能来自链路上的其他环节，只能兜底。
function extractPolicyCandidates(item) {
const primary = [];
const extra = [];
const makePush = list => v => {
if (typeof v !== "string") return;
const s = v.trim();
if (!s || s.length > 120) return;
if (s.includes("://") || /^(true|false)$/i.test(s) || /^\d+$/.test(s)) return;
if (!list.includes(s)) list.push(s);
};
const pushPrimary = makePush(primary);
const pushExtra = makePush(extra);
pushPrimary(item?.policyName);
if (typeof item?.policy === "string") pushPrimary(item.policy);
pushPrimary(item?.policy?.name);
pushPrimary(item?.finalPolicy);
pushPrimary(item?.effectivePolicy);
pushPrimary(item?.selectedPolicy);
pushPrimary(item?.proxyName);
pushPrimary(item?.nodeName);
const deep = [];
collectPolicyStrings(item, deep, 0);
for (const v of deep) {
const s = typeof v === "string"? v.trim(): "";
if (s &&!primary.includes(s)) pushExtra(v);
}
return { primary, extra };
}

function pickEntranceFromRequests(requests, baseline) {
// 基线多重集扣减：本轮开始前已存在的请求逐个扣掉，只统计本轮新增的。
// 这样入口没变时新增请求照样计票，入口变了时旧入口不会滞留。
const remaining = Object.assign({}, baseline || {});
const counts = {};
const probeMap = new Map();
for (const item of requests) {
if (!OUTBOUND_PROBE_PATTERN.test(item?.URL || "")) continue;
if ((item.URL || "").includes("?retry=")) continue;
const sig = requestSignature(item);
if (remaining[sig] > 0) {
remaining[sig] -= 1;
continue;
}
const remote = item?.remoteAddress || "";
const isProxy = /\(Proxy\)/i.test(remote);
// 本轮新增探测请求的实际策略候选：走代理的请求权重更高（直连请求也会带策略名，避免喧宾夺主）；
// 出口探测请求的候选单独计票并优先采用，与落地 IP 保持同源
const weight = isProxy ? 2 : 1;
const found = extractPolicyCandidates(item);
// 节点候选只认 Surge 标注的主字段（权重 ×10）：深挖字段来自嵌套决策链，
// 混着其他策略组的值（如 TW8 404 就是这样混进来的），不再计票
for (const name of found.primary) {
probeMap.set(name, (probeMap.get(name) || 0) + weight * 10);
}
if (!isProxy) continue;
const ip = cleanRemoteIP(remote);
if (ip) counts[ip] = (counts[ip] || 0) + 1;
}

const candidates = Array.from(probeMap.entries())
.map(([name, votes]) => ({ name, votes }))
.sort((a, b) => b.votes - a.votes);
const policyName = candidates.length ? candidates[0].name : "";
const groups = Object.entries(counts).sort((a, b) => b[1] - a[1]);
if (!groups.length) return { ip: null, distinct: 0, votes: 0, policyName: policyName, candidates: candidates };
return { ip: groups[0][0], distinct: groups.length, votes: groups[0][1], policyName: policyName, candidates: candidates };
}


const SELECTED_FIELDS = ["selected", "selectedPolicy", "selected_policy", "now", "current", "currentPolicy", "policy", "value", "choice"];

function firstStringField(obj, fields) {
if (!obj || typeof obj !== "object") return null;
for (const f of fields) {
if (typeof obj[f] === "string" && obj[f]) return obj[f];
}
return null;
}

// 注意：$surge.selectGroupDetails() 已整体弃用——实测它在用户设备上返回的
// decisions 混入了当前配置之外的组与选择（54 组 vs 本地接口 16 组），
// 凭空给出根本不存在的节点名（如 TW8 404）。组解析只用本地 HTTP API
// （/v1/policy_groups 系列），那才是当前配置的真实状态。

// 从 /v1/policy_groups 提取每个组的成员名单（policies / availablePolicyNames 等数组字段）
function buildGroupMembersMap(data) {
const map = {};
const visit = (node, keyHint) => {
if (!node || typeof node !== "object") return;
if (Array.isArray(node)) {
node.forEach(item => visit(item, keyHint));
return;
}
const name = typeof node.name === "string" && node.name ? node.name : (typeof node.group === "string" && node.group ? node.group : (keyHint || ""));
for (const key of Object.keys(node)) {
const v = node[key];
if (Array.isArray(v) && v.length && v.every(x => typeof x === "string") && /polic|member|prox/i.test(key)) {
if (name && !map[name]) map[name] = v.slice();
} else if (v && typeof v === "object") {
visit(v, key);
}
}
};
visit(data, "");
return map;
}

// 深度遍历 /v1/policy_groups 的返回：不管外层包装键名是什么（policy-groups 等），
// 把所有带 name/group 的条目按其选中字段收成 name -> 选中策略 的映射；
// 同时兼容 {组名: "策略"} / {组名: {selected: ...}} 的对象映射形式
function buildGroupSelectedMap(data) {
const map = {};
const visit = (node, keyHint) => {
if (!node || typeof node !== "object") return;
if (Array.isArray(node)) {
node.forEach(item => visit(item, keyHint));
return;
}
const name = typeof node.name === "string" && node.name ? node.name : (typeof node.group === "string" && node.group ? node.group : "");
const selected = firstStringField(node, SELECTED_FIELDS);
if (name && selected && !map[name]) map[name] = selected;
if (!name && keyHint && selected && !map[keyHint]) map[keyHint] = selected;
for (const key of Object.keys(node)) {
const v = node[key];
if (typeof v === "string") {
if (!name && v && !SELECTED_FIELDS.includes(key) && !["type", "name", "group"].includes(key) && !map[key]) map[key] = v;
} else {
visit(v, key);
}
}
};
visit(data, "");
return map;
}

// url-test / fallback / load-balance 等自动组没有手动选中项，从 test_results 里取当前生效策略
function extractAutoGroupPolicy(data, groupName) {
let found = null;
const visit = node => {
if (found || !node || typeof node !== "object") return;
if (Array.isArray(node)) {
for (const item of node) {
visit(item);
if (found) return;
}
return;
}
const name = typeof node.name === "string" ? node.name : (typeof node.group === "string" ? node.group : "");
if (name === groupName) {
found = firstStringField(node, SELECTED_FIELDS);
if (found) return;
}
if (Object.prototype.hasOwnProperty.call(node, groupName)) {
const v = node[groupName];
if (typeof v === "string" && v) {
found = v;
return;
}
if (v && typeof v === "object") {
found = firstStringField(v, SELECTED_FIELDS);
if (found) return;
}
}
for (const key of Object.keys(node)) visit(node[key]);
};
visit(data);
return found;
}

async function resolveNodeName(policyName) {
const name = String(policyName || "").trim();
if (!name) return "";
if (name === "DIRECT") return "DIRECT（直连）";
if (name === "REJECT" || name === "REJECT-DROP") return name;
let current = name;
const pgData = await httpAPIGet("/v1/policy_groups");
const groupMap = buildGroupSelectedMap(pgData);
const pgMembers = buildGroupMembersMap(pgData);
let testResults = null;
let testResultsLoaded = false;

// 成员校验：任何来源给出的解析结果，必须是该组的真实成员才采信。
// 成员名单只取本地 /v1/policy_groups；查不到成员名单时不拦。
const memberOK = (group, candidate) => {
const list = Array.isArray(pgMembers[group]) && pgMembers[group].length ? pgMembers[group] : null;
if (!list) return true;
return list.includes(candidate);
};
const topMembers = Array.isArray(pgMembers[name]) && pgMembers[name].length ? pgMembers[name] : null;

for (let i = 0; i < 3; i++) {
if (current === "DIRECT") return "DIRECT（直连）";
if (current === "REJECT" || current === "REJECT-DROP") return current;
let next = null;
let via = "";
const gate = (value, source) => {
if (!value) return null;
if (!memberOK(current, value)) return null;
via = source;
return value;
};
// 1) /v1/policy_groups 全量数据深度解析
next = gate(groupMap[current], "policy_groups");
// 2) 按组名单查 select 接口：GET /v1/policy_groups/select?group_name=xxx -> {"policy": "..."}
if (!next) {
const sel = await httpAPIGet("/v1/policy_groups/select", { group_name: current });
const v = sel ? firstStringField(sel, ["policy", "selected", "now"]) : null;
next = gate(v, "select接口");
}
// 3) 自动组 / 智能组：test_results 里的当前生效策略
if (!next) {
if (!testResultsLoaded) {
testResults = await httpAPIGet("/v1/policy_groups/test_results");
testResultsLoaded = true;
}
next = gate(extractAutoGroupPolicy(testResults, current), "test_results");
}
if (!next || next === current) break;
current = next;
}
return current;
}

// 节点名最终裁决：候选来自本轮请求记录，再用 /v1/policies 的清单校验——
// proxies 是真实节点名单、policy-groups 是组名单。候选本身已是真实节点就直接用；
// 是组名才走 resolveNodeName 翻译，且翻译结果也要在真实节点名单里才采信，
// 避免再把组名或接口错误值显示到面板上。
async function resolveNodeFromCandidates(candidates) {
if (!candidates || !candidates.length) return "";
const policies = (await httpAPIGet("/v1/policies?include_external=true")) || (await httpAPIGet("/v1/policies"));
const proxies = new Set(Array.isArray(policies?.proxies) ? policies.proxies : []);
const groups = new Set(Array.isArray(policies?.["policy-groups"]) ? policies["policy-groups"] : []);
// 外部订阅策略组里的节点在记录里可能只是 identifier，先翻译回真实节点名
const extMap = {};
if (Array.isArray(policies?.["external-policies"])) {
for (const p of policies["external-policies"]) {
if (p && typeof p.identifier === "string" && typeof p.name === "string") extMap[p.identifier] = p.name;
}
}
const translate = n => (typeof n === "string" && extMap[n]) || n;
candidates = candidates.map(c => ({ name: translate(c.name), votes: c.votes }));
const done = v => v;
const hasLists = proxies.size > 0 || groups.size > 0;
const isNode = n => proxies.has(n) && !groups.has(n);
// 严格按票数顺序裁决：票数最高的候选就是 Surge 标注的实际策略。它是组，
// 就先解析这个组、显示解析出的成员——绝不能让票数更低的游离节点名抢先。
// 请求记录深挖会挖到其他策略组的决策值（如 TW8 404），它在全局节点名单
// 里真实存在，旧逻辑“是节点就直接用”会跳过高票数组直接返回它，
// 这正是 TW8 404 一再冒充节点名的通道。
const resolveCache = {};
const resolveOnce = async n => {
if (!(n in resolveCache)) resolveCache[n] = translate(await resolveNodeName(n));
return resolveCache[n];
};
for (const c of candidates) {
if (isNode(c.name)) return done(c.name);
if (groups.has(c.name)) {
const r = await resolveOnce(c.name);
if (r && r !== c.name && !groups.has(r)) return done(r);
}
}
const resolvedList = [];
for (const c of candidates) {
const r = await resolveOnce(c.name);
if (r && !resolvedList.includes(r)) resolvedList.push(r);
if (r && isNode(r)) return done(r);
}
if (hasLists) {
const nonGroup = resolvedList.find(r => !groups.has(r));
if (nonGroup) return done(nonGroup);
const nonGroupCandidate = candidates.find(c => !groups.has(c.name));
if (nonGroupCandidate) return done(nonGroupCandidate.name);
}
return done(resolvedList[0] || candidates[0].name || "");
}

async function getEntranceIP(baseline) {
let result = pickEntranceFromRequests(await queryRecentRequests(), baseline);
// 请求记录写入有延迟：入口 IP 或策略候选任一缺失时，再等一会儿重读两次；
// 仍无候选时，从正在进行的请求（/v1/requests/active）里补找策略候选。
for (const wait of [150, 300]) {
if (result.ip && result.candidates.length) break;
await new Promise(resolve => setTimeout(resolve, wait));
const next = pickEntranceFromRequests(await queryRecentRequests(), baseline);
if (next.ip) result.ip = next.ip;
if (next.candidates.length) {
result.candidates = next.candidates;
result.policyName = next.policyName;
}
}
if (!result.candidates.length) {
try {
const active = await httpAPIGet("/v1/requests/active");
const list = Array.isArray(active?.requests) ? active.requests : [];
const act = pickEntranceFromRequests(list, {});
if (act.candidates.length) {
result.candidates = act.candidates;
result.policyName = act.policyName;
}
} catch (e) {}
}
return result;
}

// 本轮带标记记录的一次轮询，同时取入口 IP 与节点候选（同源同批）：
// 四个出口探测现在全部带标记，出现在这批记录里的 remoteAddress 就是
// 本轮真实入口，policyName 就是本轮真实策略——不需要基线扣减，也不会
// 混进上一轮迟到的记录。轮询上限约 1.6s，取不到再由调用方走旧基线逻辑。
function matchesExit(item, sources) {
if (!sources?.conflict) return true;
const url = item?.URL || "";
const endpoints = {pure: CFG.ippure, cf: CFG.cfTrace, sb: CFG.ipSB,
ipify: CFG.ipify.split("?")[0], icanhaz: CFG.icanhaz, aws: CFG.awsCheck, ident: CFG.ident};
return Object.keys(endpoints).some(k =>
  sources.sources[k] === sources.ip && url.split("?")[0] === endpoints[k]);
}
async function getTaggedEntrance(sources) {
const tag = ensureRunTag();
const waits = [0, 250, 500, 850];
let best = { ip: null, candidates: [], policyName: "" };
for (let attempt = 0; attempt < waits.length; attempt++) {
if (waits[attempt]) await new Promise(r => setTimeout(r, waits[attempt]));
const list = await queryRecentRequests();
const taggedRecords = list.filter(item => (item?.URL || "").includes(tag) && matchesExit(item, sources));
if (!taggedRecords.length) continue;
const counts = {};
const map = new Map();
for (const item of taggedRecords) {
const remote = item?.remoteAddress || "";
const isProxy = /\(Proxy\)/i.test(remote);
const found = extractPolicyCandidates(item);
const w = isProxy ? 2 : 1;
for (const n of found.primary) map.set(n, (map.get(n) || 0) + w * 10);
if (!isProxy) continue;
const ip = cleanRemoteIP(remote);
if (ip) counts[ip] = (counts[ip] || 0) + 1;
}
const candidates = Array.from(map.entries()).map(([name, votes]) => ({ name, votes })).sort((a, b) => b.votes - a.votes);
const groups = Object.entries(counts).sort((a, b) => b[1] - a[1]);
best = { ip: groups.length ? groups[0][0] : null, candidates: candidates, policyName: candidates.length ? candidates[0].name : "" };
if (best.ip && best.candidates.length) break;
}
return best;
}

// =====================================
// 18. 面板信息块
// =====================================


// 对齐说明：全角冒号占 1 个汉字宽，英文冒号只占约 1/4 宽。
// 纯净度 / 运营商 按用户指定用英文冒号，冒号后补 3 个空格，
// 使所有行的值都从同一位置开始（按实测截图：值起点差 36px ≈ 3 个空格宽）。
function buildIPBlock(name, ip, geo) {
return [
`${name}：${ip || "获取失败"}`,
`IP地区：${formatLocation(geo)}`,
`运营商：${geo?.isp || "未知"}`
].join("\n");
}

// 节点名（新实现）：只认带本轮标记的探测请求记录。标记是每轮随机生成的，
// 出现在记录 URL 里即证明这条记录属于本轮——上一轮迟到刷入的记录没有本轮
// 标记，再新也直接忽略，从根上杜绝节点名慢一拍。记录写入有延迟，轮询几次
// 等它刷入（探测响应都已返回，记录通常在头两次读取内出现）；实在等不到
// 才返回空，由调用方退回旧候选逻辑兜底。
async function resolveCurrentNodeName() {
const tag = ensureRunTag();
const waits = [0, 250, 500, 850];
for (let attempt = 0; attempt < waits.length; attempt++) {
if (waits[attempt]) await new Promise(r => setTimeout(r, waits[attempt]));
let list = await queryRecentRequests();
if (attempt >= 2) {
try {
const active = await httpAPIGet("/v1/requests/active");
if (Array.isArray(active?.requests)) list = list.concat(active.requests);
} catch (e) {}
}
const taggedRecords = list.filter(item => (item?.URL || "").includes(tag));
if (!taggedRecords.length) continue;
const map = new Map();
for (const item of taggedRecords) {
const found = extractPolicyCandidates(item);
const w = /\(Proxy\)/i.test(item?.remoteAddress || "") ? 2 : 1;
// 只认 Surge 标注的主字段：深挖字段来自嵌套决策链，混着其他组的值，不计票
for (const n of found.primary) map.set(n, (map.get(n) || 0) + w * 10);
}
const candidates = Array.from(map.entries())
.map(([name, votes]) => ({ name, votes }))
.sort((a, b) => b.votes - a.votes);
if (candidates.length) return await resolveNodeFromCandidates(candidates);
}
return "";
}

// =====================================
// 19. 总超时保护与主程序
// =====================================

totalTimer = setTimeout(() => {
finish("检测超时，请手动刷新重试。", "error");
}, CFG.totalTimeout * 1000);

// RIPEstat（RIPE NCC 路由观测）：查这个 IP 当前由哪个 ASN 宣告、持有者是谁。
// 这是运营商归属里最硬的数据；查不到或 ripestat=0 时返回 null，不影响面板。
async function getRipeASN(ip) {
if (args.ripestat === "0" || !ip || ip.includes(":")) return null;
try {
const info = await getJSON(CFG.ripeStat + "network-info/data.json?resource=" +
encodeURIComponent(ip) + "&sourceapp=ipdetection", undefined, 3.5);
const asn = String(info?.data?.asns?.[0] || "").replace(/^AS/i, "");
if (!/^\d+$/.test(asn)) return null;
const overview = await getJSON(CFG.ripeStat + "as-overview/data.json?resource=AS" +
asn + "&sourceapp=ipdetection", undefined, 3.5);
return { asn: asn, holder: String(overview?.data?.holder || "") };
} catch (e) {
return null;
}
}

// RIPEstat whois：IP 段在 RIR 的注册国家。RIPE/APNIC 段级 country 优先，
// ARIN 段常无 country，退到组织记录的 Country；EU 等区域码不算国家。
async function getRegCountry(ip) {
if (args.ripestat === "0" || !ip || ip.includes(":")) return "";
try {
const data = await getJSON(CFG.ripeStat + "whois/data.json?resource=" +
encodeURIComponent(ip) + "&sourceapp=ipdetection", undefined, 3.5);
const records = data?.data?.records;
if (!Array.isArray(records)) return "";
let orgCountry = "";
for (const record of records) {
if (!Array.isArray(record)) continue;
const fields = {};
record.forEach(f => { if (f && f.key) fields[String(f.key).toLowerCase()] = String(f.value || ""); });
const cc = String(fields.country || "").trim().toUpperCase();
if (!/^[A-Z]{2}$/.test(cc) || cc === "EU" || cc === "AP") continue;
if (fields.inetnum || fields.netrange || fields.cidr) return cc;
if (!orgCountry) orgCountry = cc;
}
return orgCountry;
} catch (e) {
return "";
}
}

async function buildPanelAttempt(sources, entranceBaseline) {
const outboundIP = sources.ip;
const initialPure = getIPPureData(outboundIP, sources.sources.pureData);

// 入口检测与下面的落地详情查询并发进行：入口记录在出口探测时已经产生，无需等全部查完
const entrancePromise = (async () => {
try {
// 先走带标记的统一轮询（入口 IP + 节点候选同批取）；取不到才退回旧的
// 基线扣减 + 节点名单独轮询逻辑。节点名只解析一次。
let ent = await getTaggedEntrance(sources);
if (!sources.conflict && !ent.ip && !ent.candidates.length) {
ent = await getEntranceIP(entranceBaseline);
if (!ent.candidates.length) {
const taggedName = await resolveCurrentNodeName();
if (taggedName) return { ip: ent.ip, geo: ent.ip && ent.ip !== outboundIP ? await getGeo(ent.ip, [], { light: true }) : null, nodeName: taggedName };
}
}
const nodeName = await resolveNodeFromCandidates(ent.candidates);
if (!ent.ip || ent.ip === outboundIP) return { ip: ent.ip, geo: null, nodeName: nodeName };
return { ip: ent.ip, geo: await getGeo(ent.ip, [], { light: true }), nodeName: nodeName };
} catch (e) {
return { ip: null, geo: null, nodeName: "" };
}
})();
// 已抓到数据的归属地兜底（不额外发请求）：ip.sb / IPPure / CF 国家码
const sbGeo = sources.sources.sb === outboundIP && sources.sources.sbData
? {
countryCode: String(sources.sources.sbData.country_code || sources.sources.sbData.countryCode || "").toUpperCase(),
country: sources.sources.sbData.country || "",
region: sources.sources.sbData.region || "",
city: sources.sources.sbData.city || "",
isp: sources.sources.sbData.isp || sources.sources.sbData.organization || sources.sources.sbData.asn_organization || ""
}
: null;

// 只有确实命中本次落地 IP 的探测才参与地理投票。
const rawPureGeo = initialPure?.geo;

const outboundFallbacks = [
sbGeo? Object.assign({}, sbGeo, { w: 0, prio: 9 }): null,
rawPureGeo? Object.assign({}, rawPureGeo, { w: 1, prio: 7 }): null,
sources.sources.cf === outboundIP && sources.sources.cfLoc? { countryCode: sources.sources.cfLoc, country: "", region: "", city: "", isp: "", w: 1, prio: 8 }: null
];

// 地理、类型、缺分复测与 RIPEstat ASN 校准并发。复测不参与出口投票。
const [outboundGeo, pureData, ripeASN, proxyCheck, ipLogs, regCountry] = await Promise.all([
getGeo(outboundIP, outboundFallbacks),
resolvePure(outboundIP, initialPure),
getRipeASN(outboundIP),
getProxyCheck(outboundIP),
getIPLogs(outboundIP),
getRegCountry(outboundIP)
]);
// 运营商以 BGP 实际宣告的 ASN 为准：地理库的 isp 名保留，末尾标注 ASN；
// 地理库没给出运营商时直接用 ASN 持有者名。查不到就不动原显示。
if (ripeASN && outboundGeo) {
const holder = ripeASN.holder.replace(/\s*-\s*[A-Z]{2}$/, "").trim();
if (!outboundGeo.isp || outboundGeo.isp === "未知") {
outboundGeo.isp = holder ? holder + " (AS" + ripeASN.asn + ")" : "AS" + ripeASN.asn;
} else if (!outboundGeo.isp.includes("AS" + ripeASN.asn)) {
outboundGeo.isp = outboundGeo.isp + " (AS" + ripeASN.asn + ")";
}
}

const entranceResult = await entrancePromise;
const entranceIP = entranceResult.ip;

// 入口与落地相同则复用归属地，避免重复查询
const entranceGeo = entranceIP && entranceIP === outboundIP ? outboundGeo : entranceResult.geo;

let score = pureData?.score;
let scoreNote = "";
if (score == null && args.score_fallback === "1" && proxyCheck?.risk != null) {
score = proxyCheck.risk;
scoreNote = "（ProxyCheck）";
}
const riskText = score == null ? "—" : score + " / 100" + scoreNote;
const typeFlags = Object.assign({}, outboundGeo?.flags);
typeFlags.regCountry = regCountry;
typeFlags.geoCountry = String(outboundGeo?.countryCode || "").toUpperCase();
// 骨干判定以 BGP 实际宣告 ASN 为准，地理库的 ASN 只作 RIPEstat 缺失时兜底。
if (ripeASN?.asn) typeFlags.asn = ripeASN.asn;
if (proxyCheck) {
if (proxyCheck.mobile) typeFlags.pcMobile = true;
if (proxyCheck.hosting) typeFlags.pcHosting = true;
if (proxyCheck.proxy) typeFlags.proxy = true;
if (proxyCheck.lease) typeFlags.lease = true;
typeFlags.residential = proxyCheck.residential;
typeFlags.business = proxyCheck.business;
}
if (ipLogs) {
if (ipLogs.hosting) typeFlags.hostingVotes = (typeFlags.hostingVotes || 0) + 1;
if (ipLogs.proxy) typeFlags.proxy = true;
if (typeFlags.residential !== true && ipLogs.residential === true) {
typeFlags.residential = true;
}
}
const type = getIPType(pureData, typeFlags);

const content = [
entranceResult.nodeName || "未知",
"",
`IP类型：${type.type}`,
`IP属性：${type.attribute}`,
`风控值：${riskText}`,
"",
buildIPBlock("入口IP", entranceIP, entranceGeo),
"",
buildIPBlock("落地IP", outboundIP, outboundGeo)
].join("\n");


// 单源/分裂不放弃面板，末尾标注置信度
let note = "";
const missing = Math.max(0, (sources.total || 0) - (sources.count || 0));
const missingText = missing ? "，" + missing + "源无返回" : "";
if (sources.consensus === "single") {
note = "提示：仅一个来源返回，未交叉验证" + (missing ? "（" + missing + "源无返回）" : "");
} else if (sources.conflict) {
const tally = Object.values(sources.votes || {}).map(v => v.count).sort((a, b) => b - a).join(":");
note = "提示：出口来源不一致（" + tally +
(sources.fallbackUsed ? "，回显全失败走兜底" : missingText) + "），结果供参考";
}
return note ? content + "\n\n" + note : content;
}

(async () => {
try {
const entranceBaseline = await snapshotEntranceBaseline();
const sources = await getOutboundSources();
if (!sources.ip) return finish("未取得可用的公网出口。", "error");
const panel = await buildPanelAttempt(sources, entranceBaseline);
finish(panel, sources.consensus === "single" || sources.conflict ? "warn" : "ok");
} catch (e) {
finish("检测异常，请稍后重试。", "error");
}
})();