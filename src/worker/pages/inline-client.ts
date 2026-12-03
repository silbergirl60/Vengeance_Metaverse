/** Tiny dependency-free client (ES2017) inlined into SSR link pages. Budget: <= 4KB. */
export const INLINE_CLIENT = `(()=>{
const K="sasohan.key",d=document,$=i=>d.getElementById(i);let m="",p=1,cur=null;
const g=()=>{try{return localStorage.getItem(K)||m}catch(e){return m}};
const s=k=>{m=k;try{localStorage.setItem(K,k);p=1}catch(e){p=0}};
const post=(u,b,k)=>fetch(u,{method:"POST",headers:{"content-type":"application/json",...(k?{Authorization:"Device "+k}:{})},body:b||"{}"});
const run=async t=>{const k=g();if(!k){cur=t;$("ob").hidden=0;return}
try{const r=await post(t.dataset.u,t.dataset.b,k);if(r.ok||r.status==409)return location.reload();t.textContent=r.status==404?"찾을 수 없어요":"잠시 뒤 다시 눌러 주세요"}catch(e){t.textContent="연결이 끊겼어요"}};
d.addEventListener("click",e=>{const t=e.target.closest("[data-act]");if(!t)return;const a=t.dataset.act;
if(a=="burn")$("bc").hidden=0;
else if(a=="share"){const u=location.href;navigator.share?navigator.share({url:u,title:d.title}).catch(()=>0):navigator.clipboard&&navigator.clipboard.writeText(u).then(()=>t.textContent="링크를 복사했어요")}
else run(t)});
$("ob").onsubmit=async e=>{e.preventDefault();const x=new FormData(e.target),er=$("er");er.textContent="";
try{const r=await post("/api/users",JSON.stringify({nickname:x.get("n"),species:x.get("s"),color:x.get("c")}));const j=await r.json();
if(!r.ok){er.textContent=r.status==429?"오늘은 더 만들 수 없어요":j.reason=="too_long"?"별명은 12자까지예요":"별명을 다시 확인해 주세요";return}
s(j.deviceKey);e.target.hidden=1;$("rc").hidden=0;$("code").textContent=j.recoveryCode;$("np").hidden=p}catch(x){er.textContent="연결이 끊겼어요"}};
$("rt").onclick=()=>{$("ob").hidden=1;$("rv").hidden=0};
$("rv").onsubmit=async e=>{e.preventDefault();const er=$("rer");er.textContent="";
try{const r=await post("/api/recover",JSON.stringify({code:new FormData(e.target).get("code")}));if(!r.ok){er.textContent=r.status==404?"복구 코드를 찾을 수 없어요":"잠시 뒤 다시 눌러 주세요";return}
s((await r.json()).deviceKey);location.reload()}catch(x){er.textContent="연결이 끊겼어요"}};
$("go").onclick=()=>cur?run(cur):location.reload();
try{if(d.body.dataset.viewer=="anon"&&g()&&!sessionStorage.sx){sessionStorage.sx=1;post("/api/session","",g()).then(r=>r.ok&&location.reload())}}catch(e){}
})();`;
