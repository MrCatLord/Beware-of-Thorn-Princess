const utf8 = s => new TextEncoder().encode(String(s));
function randomIndex(max) {
  const a = new Uint32Array(1), limit = Math.floor(0x100000000 / max) * max;
  do { crypto.getRandomValues(a); } while (a[0] >= limit);
  return a[0] % max;
}
class Buffer extends Uint8Array {
  static from(v, enc) {
    if (typeof v === 'string') {
      if (enc === 'hex') { const a=new Uint8Array(Math.floor(v.length/2)); for(let i=0;i<a.length;i++)a[i]=parseInt(v.slice(i*2,i*2+2),16); return new Buffer(a); }
      if (enc === 'ascii') { const a=new Uint8Array(v.length); for(let i=0;i<a.length;i++)a[i]=v.charCodeAt(i)&255; return new Buffer(a); }
      if (enc === 'base64') return new Buffer(base64ToBytes(v));
      return new Buffer(utf8(v));
    }
    return new Buffer(v);
  }
  static alloc(n, fill=0) { const b=new Buffer(n); b.fill(fill); return b; }
  static concat(xs) { const n=xs.reduce((s,x)=>s+x.length,0), out=new Buffer(n); let p=0; for(const x of xs){out.set(x,p);p+=x.length;} return out; }
  copy(target, targetStart=0, sourceStart=0, sourceEnd=this.length) { const x=this.subarray(sourceStart,sourceEnd); target.set(x,targetStart); return x.length; }
  readBigUInt64BE(o) { let n=0n; for(let i=0;i<8;i++) n=(n<<8n)|BigInt(this[o+i]); return n; }
  writeBigUInt64BE(n,o) { n=BigInt.asUintN(64,n); for(let i=7;i>=0;i--){this[o+i]=Number(n&255n);n>>=8n;} }
  toString(enc='utf8') {
    if(enc==='hex') return [...this].map(x=>x.toString(16).padStart(2,'0')).join('');
    if(enc==='base64') return bytesToBase64(this);
    if(enc==='ascii') return String.fromCharCode(...this);
    return new TextDecoder().decode(this);
  }
}
function bytesToBase64(bytes) { let s=''; for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length))); return btoa(s); }
function base64ToBytes(s) { const bin=atob(s.replace(/\s/g,'')), out=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i); return out; }
const K = [
  0x428a2f98d728ae22n,
  0x7137449123ef65cdn,
  0xb5c0fbcfec4d3b2fn,
  0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n,
  0x59f111f1b605d019n,
  0x923f82a4af194f9bn,
  0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n,
  0x12835b0145706fben,
  0x243185be4ee4b28cn,
  0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn,
  0x80deb1fe3b1696b1n,
  0x9bdc06a725c71235n,
  0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n,
  0xefbe4786384f25e3n,
  0xfc19dc68b8cd5b5n,
  0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n,
  0x4a7484aa6ea6e483n,
  0x5cb0a9dcbd41fbd4n,
  0x76f988da831153b5n,
  0x983e5152ee66dfabn,
  0xa831c66d2db43210n,
  0xb00327c898fb213fn,
  0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n,
  0xd5a79147930aa725n,
  0x6ca6351e003826fn,
  0x142929670a0e6e70n,
  0x27b70a8546d22ffcn,
  0x2e1b21385c26c926n,
  0x4d2c6dfc5ac42aedn,
  0x53380d139d95b3dfn,
  0x650a73548baf63den,
  0x766a0abb3c77b2a8n,
  0x81c2c92e47edaee6n,
  0x92722c851482353bn,
  0xa2bfe8a14cf10364n,
  0xa81a664bbc423001n,
  0xc24b8b70d0f89791n,
  0xc76c51a30654be30n,
  0xd192e819d6ef5218n,
  0xd69906245565a910n,
  0xf40e35855771202an,
  0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n,
  0x1e376c085141ab53n,
  0x2748774cdf8eeb99n,
  0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n,
  0x4ed8aa4ae3418acbn,
  0x5b9cca4f7763e373n,
  0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn,
  0x78a5636f43172f60n,
  0x84c87814a1f0ab72n,
  0x8cc702081a6439ecn,
  0x7ba0ea2d98160007n,
  0x7eabf2d0c21f964an,
  0x8dbe8d038b409545n,
  0x90bb1721582e8285n,
  0x99a2ad45936d4e61n,
  0x9f86e289fe03e73an,
  0xa84c4472faa9a82fn,
  0xb3df34fce89e0532n,
  0xb99bb8d7b173534fn,
  0xbc76cbab1aea1f9cn,
  0xc226a69a780f3cc3n,
  0xd304f19aa233957dn,
  0xde1be20a212129ddn,
  0xe39bb43755141950n,
  0xee84927cea48ddd2n,
  0xf3edd2773c523b67n,
  0xfbfdfe53a8d32f2an,
  0xbee2c7ab77e9e25n,
  0xe90181cf1b09e56n,
  0x25f57204c725bed8n,
];
const MASK = (1n << 64n) - 1n;
const IV = [0x6a09e667f3bcc908n,0xbb67ae8584caa73bn,0x3c6ef372fe94f82bn,0xa54ff53a5f1d36f1n,0x510e527fade682d1n,0x9b05688c2b3e6c1fn,0x1f83d9abfb41bd6bn,0x5be0cd19137e2179n];
const ror = (x, bits) => ((x >> BigInt(bits)) | (x << BigInt(64-bits))) & MASK;
const S0 = (x) => ror(x,21) ^ ror(x,31) ^ ror(x,39);
const S1 = (x) => ror(x,14) ^ ror(x,18) ^ ror(x,41);
const s0 = (x) => ror(x,1) ^ ror(x,8) ^ (x >> 7n);
const s1 = (x) => ror(x,38) ^ ror(x,55) ^ (x >> 6n);
const Ch = (x,y,z) => (x & (y ^ z)) ^ y;
const Maj = (x,y,z) => (x & (y | z)) | (y & z);
function customSHA512(input) {
  const data = Buffer.from(input);
  const size = Math.ceil((data.length + 1 + 16) / 128) * 128;
  const padded = Buffer.alloc(size);
  data.copy(padded); padded[data.length] = 0x80;
  const bits = BigInt(data.length) * 8n;
  padded.writeBigUInt64BE(bits >> 64n, size-16);
  padded.writeBigUInt64BE(bits & MASK, size-8);
  const state = [...IV];
  for (let offset=0; offset<size; offset+=128) {
    const W = Array(80).fill(0n);
    for (let i=0; i<16; i++) W[i]=padded.readBigUInt64BE(offset+i*8);
    for (let i=16; i<80; i++) W[i]=(s1(W[i-2])+W[i-7]+s0(W[i-15])+W[i-16])&MASK;
    let [a,b,c,d,e,f,g,h] = state;
    for (let i=0; i<80; i++) {
      const t1=(h+S1(e)+Ch(e,f,g)+K[i]+W[i])&MASK;
      const t2=(S0(a)+Maj(a,b,c))&MASK;
      [a,b,c,d,e,f,g,h]=[(t1+t2)&MASK,a,b,c,(d+t1)&MASK,e,f,g];
    }
    const v=[a,b,c,d,e,f,g,h];
    for(let i=0;i<8;i++) state[i]=(state[i]+v[i])&MASK;
  }
  const out=Buffer.alloc(64);
  state.forEach((x,i)=>out.writeBigUInt64BE(x,i*8));
  return out;
}
function customHmacSHA512(keyInput, data) {
  let key=Buffer.from(keyInput);
  if(key.length>128)key=customSHA512(key);
  const ipad=Buffer.alloc(128,0x52), opad=Buffer.alloc(128,0x6c);
  for(let i=0;i<key.length;i++){ipad[i]^=key[i];opad[i]^=key[i];}
  return customSHA512(Buffer.concat([opad,customSHA512(Buffer.concat([ipad,Buffer.from(data)]))]));
}

// Native eE2/eE3 callbacks. The native buffers truncate UTF-8 input to 127 bytes.
function eE2(input) {
  const bytes = Buffer.from(input, 'utf8');
  const nul = bytes.indexOf(0);
  const output = Buffer.from(bytes.subarray(0, Math.min(127, nul < 0 ? bytes.length : nul)));
  for (let i = 0; i < output.length; i++) {
    const c = output[i];
    const x = (c & 0x7f) ^ 0x37;
    output[i] = x === 0 || (i + 1) % 3 === 0 ? ((c & 7) << 4) ^ 0x37 : x;
  }
  return output;
}
function eE3(input) {
  const output = eE2(input);
  for (let i = 0; i < output.length; i++) {
    const c = output[i];
    const x = (c & 0x7f) ^ 0x46;
    output[i] = x === 0 || (i + 1) % 5 === 0 ? ((c & 31) << 2) ^ 0x46 : x;
  }
  return output;
}


const DAILY_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const HKEY_KEY = Buffer.from('LFEJGJJOKCEHODNMNFIKKONFBKIHJFKB', 'ascii');

function utcDateKey(timeSeconds) {
  const date = new Date(Number(timeSeconds) * 1000);
  return date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}
function dailyNonceAlphabet(timeSeconds) {
  const day = utcDateKey(timeSeconds);
  return Array.from({ length: 32 }, (_, i) => DAILY_ALPHABET[(day + 705 + i * 7) % 62]).join('');
}
/** Native uses 32 independent uniform draws from a daily 32-character alphabet. */
function makeNativeNonce(timeSeconds, indexSource = randomIndex) {
  const alphabet = dailyNonceAlphabet(timeSeconds);
  return Array.from({ length: 32 }, () => alphabet[indexSource(32)]).join('');
}
function reflectedCrc32(bytes, polynomial) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? polynomial : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function hex(value) { return value.toString(16).toUpperCase(); }
async function signNative(input) {
  const hkey = await crypto.subtle.importKey('raw', HKEY_KEY, {name:'HMAC', hash:'SHA-512'}, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', hkey, utf8(input.path + input.time + input.debugInfo)));
  const hash = customHmacSHA512(eE2(input.path + input.time), eE3(input.debugInfo + input.osVersion + input.version)).toString('hex');
  return {
    _time: input.time,
    nonce: makeNativeNonce(input.time),
    hkey: hex(reflectedCrc32(digest, 0x88a4b5a0)),
    _rnd: '14:' + hex(reflectedCrc32(Buffer.from(hash, 'ascii'), 0xad350290)),
  };
}


// Heybox Daily for Surge WebView. API behavior is community-reversed, not official.
const MD5_SHIFT = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
const MD5_K = Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*4294967296)>>>0);
function md5(text) {
  const input=utf8(text), n=input.length, total=((n+9+63)>>6)<<6, data=new Uint8Array(total); data.set(input); data[n]=128;
  const bits=BigInt(n)*8n; for(let i=0;i<8;i++)data[total-8+i]=Number((bits>>BigInt(i*8))&255n);
  let a0=0x67452301,b0=0xefcdab89,c0=0x98badcfe,d0=0x10325476;
  for(let off=0;off<total;off+=64){let a=a0,b=b0,c=c0,d=d0;const M=new Uint32Array(16);for(let j=0;j<16;j++)M[j]=(data[off+j*4]|data[off+j*4+1]<<8|data[off+j*4+2]<<16|data[off+j*4+3]<<24)>>>0;
    for(let i=0;i<64;i++){let F,g;if(i<16){F=(b&c)|(~b&d);g=i;}else if(i<32){F=(d&b)|(~d&c);g=(5*i+1)%16;}else if(i<48){F=b^c^d;g=(3*i+5)%16;}else{F=c^(b|~d);g=(7*i)%16;}const x=(a+F+MD5_K[i]+M[g])|0,sh=MD5_SHIFT[i];const rot=(x<<sh)|(x>>>(32-sh));a=d;d=c;c=b;b=(b+rot)|0;}
    a0=(a0+a)|0;b0=(b0+b)|0;c0=(c0+c)|0;d0=(d0+d)|0;
  }
  return [a0,b0,c0,d0].map(x=>[x&255,(x>>>8)&255,(x>>>16)&255,(x>>>24)&255].map(v=>v.toString(16).padStart(2,'0')).join('')).join('');
}
function normalizePath(path){return '/'+path.split('/').filter(Boolean).join('/')+'/';}
const WEB_ALPHA='AB45STUVWZEFGJ6CH01D237IXYPQRKLMN89';
function mapChars(text,chars){return Array.from(text).map(c=>chars[c.charCodeAt(0)%chars.length]).join('');}
function webSignature(path,time=Math.floor(Date.now()/1000),nonce=bytesToHex(randomBytes(16)).toUpperCase()){
  const parts=[mapChars(String(time+1),WEB_ALPHA.slice(0,-2)),mapChars(normalizePath(path),WEB_ALPHA),mapChars(nonce,WEB_ALPHA)];let mixed='';for(let i=0;i<Math.max(...parts.map(x=>x.length));i++)for(const p of parts)mixed+=p[i]||'';
  const digest=md5(mixed.slice(0,20)), input=Array.from(digest.slice(-6)).map(x=>x.charCodeAt(0));
  const double=n=>(n&128)?((n<<1)^27)&255:n<<1, triple=n=>double(n)^n, k=n=>triple(double(n)), c=n=>k(triple(double(n))), s=n=>c(n)^k(n)^triple(n), transforms=[s,c,k,triple];
  const tail=input.slice(4).reduce((a,b)=>a+b,0);let total=tail;for(let row=0;row<4;row++)total+=input.slice(0,4).reduce((x,v,col)=>x^transforms[(col-row+4)%4](v),0);
  return {hkey:mapChars(digest.slice(0,5),WEB_ALPHA.slice(0,-4))+String(total%100).padStart(2,'0'),_time:String(time),nonce};
}
function randomBytes(n){const b=new Uint8Array(n);crypto.getRandomValues(b);return b;}
function bytesToHex(b){return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');}
function uuid(){const a=randomBytes(16);a[6]=(a[6]&15)|64;a[8]=(a[8]&63)|128;const h=bytesToHex(a);return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);}
function gzipStore(bytes){
  if(bytes.length>65535)throw new Error('上报内容过长');const n=bytes.length,out=new Uint8Array(10+5+n+8);out.set([31,139,8,0,0,0,0,0,0,255],0);out[10]=1;out[11]=n&255;out[12]=(n>>>8)&255;const inv=(~n)&65535;out[13]=inv&255;out[14]=inv>>>8;out.set(bytes,15);
  const crc=reflectedCrc32(bytes,0xedb88320);let p=15+n;for(let i=0;i<4;i++)out[p+i]=(crc>>>(8*i))&255;const size=n>>>0;for(let i=0;i<4;i++)out[p+4+i]=(size>>>(8*i))&255;return out;
}
const RSA_N_B64URL='2YI1cAIik42eeZxvpluq900lOBArzWKgzCEv24Qo9kGh-RiPymW9kwafggb1I_UixZ5iUNJMx8x6BmQkPPFXrwn3xeyXjxhfXJikKqLZX0ym1eKMVeYi8-yUhum_1YOwF7a06JTbVrGvB4gdLSNGApWGkJTl5uFMS3ksUMEhRE8';
function base64urlToBytes(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return base64ToBytes(s);}
function bytesToBigInt(b){let x=0n;for(const v of b)x=(x<<8n)|BigInt(v);return x;}
function bigIntToBytes(x,n){const a=new Uint8Array(n);for(let i=n-1;i>=0;i--){a[i]=Number(x&255n);x>>=8n;}return a;}
function modPow(b,e,m){let r=1n;while(e>0n){if(e&1n)r=(r*b)%m;b=(b*b)%m;e>>=1n;}return r;}
function rsaPkcs1Encrypt(message, modulusBytes=base64urlToBytes(RSA_N_B64URL), exponent=65537n){const k=modulusBytes.length;if(message.length>k-11)throw new Error('RSA 明文过长');const ps=new Uint8Array(k-message.length-3);for(let i=0;i<ps.length;){const z=randomBytes(Math.min(64,ps.length-i));for(const v of z)if(v&&i<ps.length)ps[i++]=v;}const em=new Uint8Array(k);em[0]=0;em[1]=2;em.set(ps,2);em[2+ps.length]=0;em.set(message,3+ps.length);return bigIntToBytes(modPow(bytesToBigInt(em),exponent,bytesToBigInt(modulusBytes)),k);}
function androidBase64(bytes){const s=bytesToBase64(bytes);return (s.match(/.{1,76}/g)||[]).join('\n')+'\n';}
async function encryptReport(events,time=String(Math.floor(Date.now()/1000))){const keyBytes=randomBytes(8),aesKey=bytesToHex(keyBytes);const aes=await crypto.subtle.importKey('raw',utf8(aesKey),{name:'AES-CBC'},false,['encrypt']);const payload=gzipStore(utf8(JSON.stringify({events})));const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-CBC',iv:utf8('abcdefghijklmnop')},aes,payload));const data=androidBase64(encrypted),key=androidBase64(rsaPkcs1Encrypt(utf8(aesKey)));return {data,key,sid:md5(key+time)+md5(data),time};}
function shareEvent(action,content,sessionId,time=Math.floor(Date.now()/1000)){return {type:action==='tap'?'4':'3',path:'/share/behavior/'+action,time:String(time),addition:{...content,...(action==='show'?{}:{plat:'WechatSession'}),h_session_id:sessionId}};}
function parseArgs(s){const o={};for(const [k,v] of new URLSearchParams(s||''))o[k]=v;return o;}
function truthy(v){return v==='1'||v==='true'||v==='yes'||v==='on';}
function req(method,url,headers,body){return new Promise((resolve,reject)=>{const opts={url,headers,timeout:20,'auto-cookie':false,'auto-redirect':false};if(body!==undefined)opts.body=body;const fn=$httpClient[method];fn(opts,(error,response,data)=>{if(error)return reject(new Error('网络请求失败'));if(!response||response.status<200||response.status>=300)return reject(new Error('HTTP '+(response&&response.status||'unknown')));resolve(String(data||''));});});}
function queryString(q){const p=new URLSearchParams();for(const [k,v] of Object.entries(q))if(v!==undefined&&v!==null)p.set(k,String(v));return p.toString();}
function cookieHeader(s,web){return web?'pkey='+s.pkey+'; x_xhh_tokenid='+s.x_xhh_tokenid+'; x_pkey='+s.pkey+'; x_heybox_id='+s.heybox_id:'pkey='+s.pkey+'; x_xhh_tokenid='+s.x_xhh_tokenid;}
function userAgent(s){return 'Mozilla/5.0 (Linux; Android '+(s.os_version||'14')+'; '+(s.device_info||'Android')+'; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.7499.192 Mobile Safari/537.36';}
function webHeaders(s){return {'User-Agent':userAgent(s),'Accept':'application/json, text/plain, */*','Origin':'https://web.xiaoheihe.cn','Referer':'https://web.xiaoheihe.cn/','X-Requested-With':'com.max.xiaoheihe','Cookie':cookieHeader(s,true)};}
function createClient(s){
  async function request(host,path,params,headers,body){const url='https://'+host+path+'?'+queryString(params);const text=await req(body===undefined?'get':'post',url,headers,body);let data;try{data=JSON.parse(text);}catch{throw new Error('接口返回非 JSON：'+path);}if(!data||data.status!=='ok'){const status=data&&/^[a-z_]{1,32}$/.test(data.status||'')?data.status:'unknown';throw new Error('接口未成功：'+path+'（'+status+'）');}return data.result;}
  async function web(path,extra={},host='api.xiaoheihe.cn',body){const sig=webSignature(path),q={app:'heybox',os_type:'web',x_app:'heybox',x_client_type:'web',x_os_type:'Android',x_client_version:s.version,version:'999.0.4',heybox_id:s.heybox_id,...extra,...sig};const h=webHeaders(s);if(body!==undefined)h['Content-Type']='application/x-www-form-urlencoded;charset=UTF-8';return request(host,path,q,h,body);}
  async function native(path){if(s.version!=='1.3.398'||s.build!=='1142'||s.shader_version!=='14')throw new Error('原生签名只核实支持 APP 1.3.398 / build 1142 / shader 14；当前捕获为 '+(s.version||'?')+' / build '+(s.build||'?')+' / shader '+(s.shader_version||'?'));if(!s.device_id||!s.os_version||!s.device_info)throw new Error('Cookie 已抓到，但设备参数不全；请打开小黑盒刷新页面后再试');const time=String(Math.floor(Date.now()/1000));const sig=await signNative({path:normalizePath(path),time,debugInfo:s.device_id+s.heybox_id,osVersion:s.os_version,version:s.version});const q={heybox_id:s.heybox_id,imei:s.device_id,device_info:s.device_info,os_type:'Android',x_os_type:'Android',x_client_type:'mobile',os_version:s.os_version,version:s.version,build:s.build,dw:'360',channel:'heybox',x_app:'heybox',time_zone:'Asia/Shanghai',...sig};return request('api.xiaoheihe.cn',path,q,{'User-Agent':'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/41.0.2272.118 Safari/537.36 ApiMaxJia/1.0','Accept':'application/json','Referer':'http://api.maxjia.com/','Cookie':cookieHeader(s,false)});}
  return {web,native,report:async(event,sessionId)=>{const e=await encryptReport([event]);return web('/account/data_report/',{type:'104',time_:e.time,session_id:sessionId},'data.xiaoheihe.cn','data='+encodeURIComponent(e.data)+'&key='+encodeURIComponent(e.key)+'&sid='+encodeURIComponent(e.sid));}};
}
function accountTasks(result,account){if(String(result&&result.user&&result.user.userid)!==String(account))throw new Error('任务列表账号不匹配或登录已过期');const daily=result.task_list&&result.task_list.find(g=>g.title==='每日任务');if(!daily||!Array.isArray(daily.tasks))throw new Error('每日任务列表为空或接口已变化');const out={};for(const t of daily.tasks){const id=String(t.report_extra&&t.report_extra.task_id||'sign');if(['1','19','31'].includes(id))out[id]=t.state;}for(const id of ['1','19','31'])if(!['waiting','finish'].includes(out[id]||''))throw new Error('每日任务 '+id+' 缺失或状态变化');return out;}
function signedToday(st){return ['ok','ignore'].includes(st&&st.state||'')&&Number(st.signed_date)===Math.floor((Date.now()/1000+8*3600)/86400);}
function findGames(node,out=[]){if(!node||typeof node!=='object')return out;if(node.appid&&node.h_src&&!out.some(x=>x.app_id===String(node.appid)))out.push({app_id:String(node.appid),h_src:String(node.h_src)});for(const v of Object.values(node))findGames(v,out);return out;}
async function selectShare(client,id){if(id==='1'){const f=await client.web('/bbs/app/feeds',{offset:'0',limit:'20',pull:'1',last_pull:'1'});const p=(f.links||[]).find(x=>(x.linkid||x.link_id)&&x.h_src);if(!p)throw new Error('未找到可分享帖子');return {src:'link',link_id:String(p.linkid||p.link_id),h_src:p.h_src};}const games=findGames(await client.web('/game/all_recommend/v2'));if(!games.length)throw new Error('未找到游戏条目');if(id==='19')return {src:'game_detail',...games[0]};for(const g of games.slice(0,5)){const c=await client.web('/bbs/app/link/game/comments',{appid:g.app_id,api_version:'4',offset:'0',limit:'20'});const r=(c.links||[]).find(x=>(x.linkid||x.link_id)&&x.userid);if(!r)continue;const d=await client.web('/game/comment/share_data/',{appid:g.app_id,userid:String(r.userid)});if(d&&d.comment_detail&&d.comment_detail.linkid)return {src:'game_comment',link_id:String(d.comment_detail.linkid)};}throw new Error('未找到游戏评价');}
function pause(ms){return new Promise(r=>setTimeout(r,ms));}
const SIGN_DELAYS=[2000,3000,5000,10000];
async function taskList(client,account){return accountTasks(await client.web('/task/list_v2/'),account);}
async function runTasks(session,args){const client=createClient(session),enabled={sign:truthy(args.sign),post:truthy(args.post),game:truthy(args.game),review:truthy(args.review)};console.log('[Heybox] run flags sign='+enabled.sign+' post='+enabled.post+' game='+enabled.game+' review='+enabled.review);let states=await taskList(client,session.heybox_id),signed;console.log('[Heybox] initial task states '+JSON.stringify(states));
  if(enabled.sign){const st=await client.native('/task/sign_v4/get_sign_state');signed=signedToday(st);if(!signed){await client.native('/task/sign_v3/sign');for(const d of SIGN_DELAYS){await pause(d);if(signedToday(await client.native('/task/sign_v4/get_sign_state'))){signed=true;break;}}if(!signed)throw new Error('签到提交后未能确认到账；已停止后续任务');}}
  const items=[['1','post'],['19','game'],['31','review']];for(const [id,keyName]of items){if(!enabled[keyName]||states[id]==='finish'){console.log('[Heybox] share task '+id+' skipped, state='+states[id]);continue;}console.log('[Heybox] share task '+id+' preparing');const content=await selectShare(client,id),sid=uuid();for(const action of ['show','tap','success']){await client.report(shareEvent(action,content,sid),sid);if(action==='tap')await pause(2000);}let settled=false;for(const d of SIGN_DELAYS){await pause(d);states=await taskList(client,session.heybox_id);if(states[id]==='finish'){settled=true;break;}}if(!settled)throw new Error('分享任务 '+id+' 上报后未结算，已停止后续任务');}
  states=await taskList(client,session.heybox_id);if(enabled.sign&&!signed)signed=signedToday(await client.native('/task/sign_v4/get_sign_state'));const remain=[];if(enabled.sign&&!signed)remain.push('签到');if(enabled.post&&states['1']!=='finish')remain.push('分享帖子');if(enabled.game&&states['19']!=='finish')remain.push('分享游戏');if(enabled.review&&states['31']!=='finish')remain.push('分享评价');return {signed,states,remain};}
function headerValue(headers,name){if(!headers)return '';const k=Object.keys(headers).find(x=>x.toLowerCase()===name.toLowerCase());return k?String(headers[k]):'';}
function cookieMap(raw){const o={};for(const part of raw.split(';')){const i=part.indexOf('=');if(i>0)o[part.slice(0,i).trim()]=part.slice(i+1).trim();}return o;}
function captureRequest(r){try{const u=new URL(r.url),cookies=cookieMap(headerValue(r.headers,'Cookie'));if(u.hostname!=='api.xiaoheihe.cn')return false;const old=JSON.parse($persistentStore.read('HeyboxDaily.Session.v1')||'{}'),q=u.searchParams;
  const pkey=cookies.pkey||cookies.x_pkey||old.pkey,token=cookies.x_xhh_tokenid||old.x_xhh_tokenid,heybox_id=cookies.x_heybox_id||q.get('heybox_id')||old.heybox_id;if(!pkey||!token||!heybox_id)return false;
  const next={pkey,x_xhh_tokenid:token,heybox_id,device_id:q.get('imei')||q.get('device_id')||old.device_id,device_info:q.get('device_info')||q.get('device_model')||old.device_info,os_version:q.get('os_version')||old.os_version,version:q.get('x_client_version')||(q.get('version')&&q.get('version')!=='999.0.4'?q.get('version'):old.version),build:q.get('build')||old.build,shader_version:q.get('shader_version')||q.get('shader')||old.shader_version||'14',saved_at:Date.now()};
  if($persistentStore.write(JSON.stringify(next),'HeyboxDaily.Session.v1'))return true;return false;
 }catch(_){return false;}}
function notify(title,body){try{$notification.post(title,'小黑盒每日任务',body);}catch(e){try{console.log('[Heybox] notification unavailable: '+String(e));}catch(_){}}}
async function main(){const rawArgument=typeof $argument==='string'?$argument.trim():'';let args=parseArgs(rawArgument);const fromEditor=typeof $trigger==='string'&&$trigger==='editor';if(fromEditor&&!rawArgument){const allowed=$persistentStore.read('HeyboxDaily.CookieEnabled.v1')==='true';if(!allowed){notify('小黑盒手动运行','编辑器执行没有模块参数，且尚未保存 Cookie 开关许可；请先开启 cookie 并打开 App 捕获登录态，然后在编辑器输入 mode=run&sign=false&post=true&game=true&review=true。');$done();return;}args={mode:'run',cookie:'true',sign:'false',post:'true',game:'true',review:'true'};notify('小黑盒手动运行','编辑器无参数模式：将只检查三项分享，不调用未兼容的原生签到。');}const mode=args.mode||'run';try{console.log('[Heybox] start trigger='+(typeof $trigger==='string'?$trigger:'unknown')+' mode='+mode+' argumentPresent='+String(!!rawArgument));}catch(_){}if(mode==='status'){let s=null;try{s=JSON.parse($persistentStore.read('HeyboxDaily.Session.v1')||'null');}catch(_){}const captured=!!(s&&s.pkey&&s.x_xhh_tokenid&&s.heybox_id);const fields=[['设备ID','device_id'],['设备型号','device_info'],['系统版本','os_version'],['APP版本','version'],['build','build'],['shader','shader_version']];const missing=fields.filter(([_,k])=>!s||!s[k]).map(([label])=>label);const compatible=!!(s&&s.version==='1.3.398'&&s.build==='1142'&&s.shader_version==='14');const info='登录态：'+(captured?'已保存':'未捕获')+'；缺少：'+(missing.length?missing.join('、'):'无')+'；捕获版本：'+(s&&s.version||'?')+' / build '+(s&&s.build||'?')+' / shader '+(s&&s.shader_version||'?')+'；签名器：'+(compatible?'匹配':'不匹配');notify('小黑盒 Cookie 状态',info);$done();return;}if(mode==='clear'){$persistentStore.write(null,'HeyboxDaily.Session.v1');$persistentStore.write(null,'HeyboxDaily.CaptureNotified.v3');$persistentStore.write(null,'HeyboxDaily.CaptureNotified.v1');$persistentStore.write(null,'HeyboxDaily.CookieEnabled.v1');notify('小黑盒登录态','已清除本地保存的登录态');$done();return;}if(mode==='capture'){$persistentStore.write(truthy(args.cookie)?'true':'false','HeyboxDaily.CookieEnabled.v1');if(truthy(args.cookie)){const captured=captureRequest(typeof $request==='object'?$request:{});if(captured){console.log('[Heybox] App request captured; login session is stored locally.');if($persistentStore.read('HeyboxDaily.CaptureNotified.v3')!=='1'){notify('小黑盒登录态','v3 已捕获并保存登录态，可运行“查看 Cookie 状态”确认字段。');$persistentStore.write('1','HeyboxDaily.CaptureNotified.v3');}}else{console.log('[Heybox] matching API request seen, but required session fields were not available; no credential values logged.');}}$done();return;}
  if(!truthy(args.cookie)){console.log('[Heybox] Cookie 开关关闭，未发起请求');$done();return;}
  let session;try{session=JSON.parse($persistentStore.read('HeyboxDaily.Session.v1')||'null');}catch(_){}
  if(!session||!session.pkey||!session.x_xhh_tokenid||!session.heybox_id){const m='未抓到登录态。启用 Cookie 后，请在已登录的小黑盒中刷新一次页面。';notify('小黑盒：尚未准备好',m);console.log('[Heybox] no captured session');$done();return;}
  try{const result=await runTasks(session,args);const done=[];if(args.sign==='true'||args.sign==='1')done.push(result.signed?'签到':'签到待处理');if(args.post==='true'||args.post==='1')done.push(result.states['1']==='finish'?'帖子分享':'帖子待处理');if(args.game==='true'||args.game==='1')done.push(result.states['19']==='finish'?'游戏分享':'游戏待处理');if(args.review==='true'||args.review==='1')done.push(result.states['31']==='finish'?'评价分享':'评价待处理');const msg=done.join('、')+(result.remain.length?'；未完成：'+result.remain.join('、'):'；已通过任务列表回读');notify('小黑盒每日任务',msg);console.log('[Heybox] run finished; remaining='+result.remain.length);}
  catch(e){const msg=e&&e.message?String(e.message):'任务执行失败';notify('小黑盒任务未全部完成',msg);console.log('[Heybox] '+msg);}
  $done();}
if(typeof module!=='undefined'&&module.exports){module.exports={md5,webSignature,gzipStore,rsaPkcs1Encrypt,encryptReport,shareEvent,accountTasks,signedToday,findGames,selectShare,parseArgs,runTasks,signNative,bytesToBase64,base64ToBytes};}else{main();}
