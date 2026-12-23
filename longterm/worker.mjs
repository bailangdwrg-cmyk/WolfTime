// WolfTime owner-only OAuth backend. No Google tokens are sent to the browser.
const DAY=86400000, TTL=180*DAY, STATE_TTL=600000;
const SCOPE="openid email https://www.googleapis.com/auth/calendar.events";
const SC="__Host-wt_session", OC="__Host-wt_oauth";
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
function json(value,status=200,extra={}){return new Response(JSON.stringify(value),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8",...extra}})}
function redirect(url,cookies=[]){const h=new Headers({...headers,Location:url});for(const c of cookies)h.append("Set-Cookie",c);return new Response(null,{status:303,headers:h})}
function cookie(name,value,age){return name+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+age}
function readCookie(req,name){const p=(req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));const v=p?.slice(name.length+1)||"";return /^[a-f0-9]{64}$/.test(v)?v:""}
function random(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("")}
async function digest(v){return new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v)))}
async function key(v){return "session:"+Array.from(await digest(v),x=>x.toString(16).padStart(2,"0")).join("")}
async function challenge(v){return btoa(String.fromCharCode(...await digest(v))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_")}
function fail(status=401,message="请重新连接 Google 日历"){return json({error:{message}},status)}
function isApi(path){return path==="/api/events"||/^\/api\/events\/[A-Za-z0-9_-]{1,1024}$/.test(path)}
function isMutation(req){return req.method==="POST"||req.method==="PATCH"}
function permitted(req,origin){return req.headers.get("Origin")===origin}
function configured(e){return typeof e.APP_ORIGIN==="string"&&/^https:\/\/[a-z0-9.-]+$/i.test(e.APP_ORIGIN)&&!!e.GOOGLE_CLIENT_ID&&!!e.GOOGLE_CLIENT_SECRET&&!!e.OWNER_EMAIL}
function validEvent(method,path,body){if(!body||typeof body!=="object"||Array.isArray(body))return false;const allowed=new Set(["summary","description","extendedProperties","start","end","reminders",...(method==="POST"?["id"]:[])]);if(!Object.keys(body).length||Object.keys(body).some(k=>!allowed.has(k)))return false;if(method==="POST")return path==="/api/events"&&typeof body.id==="string"&&/^[a-v0-9]{5,1024}$/.test(body.id)&&!!body.start&&!!body.end&&typeof body.summary==="string";return method==="PATCH"&&path!=="/api/events"}
// Compatible with Workers before 2026-12-22: never follow redirects carrying credentials.
async function secureFetch(url,options={}){const response=await fetch(url,{...options,redirect:"manual"});if(response.status>=300&&response.status<400&&response.status!==304){await response.body?.cancel();throw new Error("Unexpected upstream redirect")}return response}
async function googleToken(env,params){let r;try{r=await secureFetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID.trim(),client_secret:env.GOOGLE_CLIENT_SECRET.trim(),...params}).toString()})}catch{const e=new Error("Google token endpoint unavailable");e.safeCode="token_network";throw e}const data=await r.json().catch(()=>({}));if(!r.ok||!data.access_token){const e=new Error("Google 授权暂不可用");e.invalid=data.error==="invalid_grant";e.safeCode=["invalid_client","invalid_grant","unauthorized_client","invalid_request","invalid_scope","redirect_uri_mismatch"].includes(data.error)?"token_"+data.error:"token_http_"+(r.status>=400&&r.status<=599?r.status:502);throw e}return data}
export class SessionStore {
 constructor(state,env){this.state=state;this.env=env;this.inflight=new Map()}
 async session(req){const id=readCookie(req,SC);if(!id)return null;const k=await key(id),s=await this.state.storage.get(k);if(!s||s.until<=Date.now()){if(s)await this.state.storage.delete(k);return null}return {id,k,s}}
 async fresh(k,oldToken){const s=await this.state.storage.get(k);if(!s||s.until<=Date.now())return null;if(s.access&&s.accessUntil>Date.now()+60000&&(!oldToken||oldToken!==s.access))return s.access;
  if(this.inflight.has(k))return this.inflight.get(k);
  const job=(async()=>{try{const t=await googleToken(this.env,{grant_type:"refresh_token",refresh_token:s.refresh});return await this.state.storage.transaction(async tx=>{const current=await tx.get(k);if(!current||current.until<=Date.now())return null;current.access=t.access_token;current.accessUntil=Date.now()+Number(t.expires_in||3600)*1000;current.refresh=t.refresh_token||current.refresh;await tx.put(k,current);return current.access})}catch(e){if(e.invalid){await this.state.storage.delete(k);return null}throw e}})();
  this.inflight.set(k,job);try{return await job}finally{this.inflight.delete(k)}}
 async fetch(req){try{return await this.handle(req)}catch{return fail(503,"连接服务暂不可用，请稍后重试")}}
 async handle(req){const env=this.env,url=new URL(req.url),p=url.pathname,store=this.state.storage;
  if(!configured(env)||url.origin!==env.APP_ORIGIN)return fail(503,"长期授权后端尚未配置");
  if(p==="/auth/start"&&req.method==="GET"){
   const state=random(),verifier=random();await store.put("oauth:"+state,{verifier,until:Date.now()+STATE_TTL});
   // Clean expired records during a new login; no periodic background work.
   const records=await store.list({limit:100});for(const [k,v] of records)if(v.until<=Date.now())await store.delete(k);
   const g=new URL("https://accounts.google.com/o/oauth2/v2/auth");g.search=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID.trim(),redirect_uri:env.APP_ORIGIN+"/auth/callback",response_type:"code",scope:SCOPE,access_type:"offline",prompt:"consent",state,code_challenge:await challenge(verifier),code_challenge_method:"S256",login_hint:env.OWNER_EMAIL}).toString();return redirect(g.toString(),[cookie(OC,state,600)])
  }
  if(p==="/auth/callback"&&req.method==="GET"){
   const state=readCookie(req,OC),clear=cookie(OC,"",0);if(!state||url.searchParams.get("state")!==state)return redirect("/?auth=state_error",[clear]);
   const entry=await store.transaction(async tx=>{const v=await tx.get("oauth:"+state);await tx.delete("oauth:"+state);return v});
   if(!entry||entry.until<=Date.now()||!url.searchParams.get("code")||url.searchParams.has("error"))return redirect("/?auth=cancelled",[clear]);
   let stage="token_unknown";try{const t=await googleToken(env,{grant_type:"authorization_code",code:url.searchParams.get("code"),redirect_uri:env.APP_ORIGIN+"/auth/callback",code_verifier:entry.verifier});
    stage="profile_network";const u=await secureFetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{Authorization:"Bearer "+t.access_token}});stage="profile_response";const profile=await u.json();
    if(!u.ok)return redirect("/?auth=profile_http",[clear]);
    if(profile.email_verified!==true||String(profile.email).toLowerCase()!==env.OWNER_EMAIL.trim().toLowerCase())return redirect("/?auth=owner_mismatch",[clear]);
    if(!t.refresh_token)return redirect("/?auth=refresh_missing",[clear]);
    if(!String(t.scope||"").split(" ").includes("https://www.googleapis.com/auth/calendar.events"))return redirect("/?auth=scope_missing",[clear]);
    stage="session_storage";
    const id=random(),now=Date.now(),previous=await this.session(req);if(previous)await store.delete(previous.k);
    await store.put(await key(id),{refresh:t.refresh_token,access:t.access_token,accessUntil:now+Number(t.expires_in||3600)*1000,until:now+TTL,touched:now});
    stage="session_cookie";return redirect("/",[clear,cookie(SC,id,TTL/1000)])
   }catch(e){const code=stage==="token_unknown"&&typeof e?.safeCode==="string"&&/^token_(?:invalid_client|invalid_grant|unauthorized_client|invalid_request|invalid_scope|redirect_uri_mismatch|network|http_[45][0-9]{2})$/.test(e.safeCode)?e.safeCode:stage;return redirect("/?auth="+code,[clear])}
  }
  if(p==="/auth/session"&&req.method==="GET"){const a=await this.session(req);if(!a)return json({connected:false});const extra={};if(Date.now()-a.s.touched>DAY){const renewed=await store.transaction(async tx=>{const v=await tx.get(a.k);if(!v||v.until<=Date.now())return false;v.touched=Date.now();v.until=v.touched+TTL;await tx.put(a.k,v);return true});if(!renewed)return json({connected:false});extra["Set-Cookie"]=cookie(SC,a.id,TTL/1000)}return json({connected:true},200,extra)}
  if(p==="/auth/logout"&&req.method==="POST"){if(!permitted(req,env.APP_ORIGIN))return fail(403,"请求来源不允许");const a=await this.session(req);if(a)await store.delete(a.k);return json({connected:false},200,{"Set-Cookie":cookie(SC,"",0)})}
  if(!isApi(p))return fail(404,"接口不存在");
  if(!["GET","POST","PATCH"].includes(req.method)||(req.method==="POST"&&p!=="/api/events")||(req.method==="PATCH"&&p==="/api/events"))return fail(405,"不支持的操作");
  if(isMutation(req)&&!permitted(req,env.APP_ORIGIN))return fail(403,"请求来源不允许");
  const a=await this.session(req);if(!a)return fail();
  const target=new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events"+p.slice("/api/events".length));const params=new Set(["timeMin","timeMax","singleEvents","maxResults","pageToken"]);for(const [k,v] of url.searchParams){if(req.method!=="GET"||!params.has(k))return fail(400,"不支持的查询参数");target.searchParams.append(k,v)}
  let body;const forward={};if(isMutation(req)){if(!req.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))return fail(415,"需要 JSON");if(Number(req.headers.get("Content-Length")||0)>30000)return fail(413,"数据过大");body=await req.text();if(body.length>30000)return fail(413,"数据过大");let obj;try{obj=JSON.parse(body)}catch{return fail(400,"JSON 格式错误")}if(!validEvent(req.method,p,obj))return fail(400,"不支持的日程字段");forward["Content-Type"]="application/json";if(req.method==="PATCH"){const tag=req.headers.get("If-Match");if(!tag||tag==="*")return fail(428,"修改日程需要版本号");forward["If-Match"]=tag}}
  const call=token=>secureFetch(target,{method:req.method,body,headers:{...forward,Authorization:"Bearer "+token}});
  let token=await this.fresh(a.k);if(!token)return fail();let response=await call(token);if(response.status===401){await response.body?.cancel();token=await this.fresh(a.k,token);if(!token)return fail();response=await call(token)}
  return new Response(response.body,{status:response.status,headers:{...headers,"Content-Type":response.headers.get("Content-Type")||"application/json"}})
 }
}
export default {async fetch(req,env){const p=new URL(req.url).pathname;if(p==="/auth/version"&&req.method==="GET")return json({version:"longterm-diagnostic-2"});if(p.startsWith("/auth/")||p.startsWith("/api/")){if(req.headers.get("Sec-Fetch-Site")==="cross-site"&&!["/auth/start","/auth/callback"].includes(p))return fail(403,"请求来源不允许");return env.SESSIONS.get(env.SESSIONS.idFromName("owner")).fetch(req)}return env.ASSETS.fetch(req)}};
