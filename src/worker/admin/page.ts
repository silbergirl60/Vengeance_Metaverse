// Static page: contains no data. All rendering uses textContent (no HTML injection).
export const PAGE = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>관리</title>
<style>body{font-family:sans-serif;max-width:720px;margin:1rem auto;padding:0 1rem}li{margin:.6rem 0;padding:.5rem;border:1px solid #ccc}button{margin-right:.4rem}.h{color:#a00}</style>
</head><body>
<h1>신고 관리</h1>
<p><input id="tok" type="password" placeholder="관리자 토큰"> <button id="go">불러오기</button></p>
<p id="msg"></p><ul id="list"></ul>
<script>
(function(){
  var tok=document.getElementById('tok'),msg=document.getElementById('msg'),list=document.getElementById('list');
  tok.value=sessionStorage.getItem('adm')||'';
  function api(method,path){
    return fetch(path,{method:method,headers:{Authorization:'Bearer '+tok.value,Accept:'application/json'}});
  }
  function load(){
    sessionStorage.setItem('adm',tok.value);
    api('GET','/admin/reports?format=json').then(function(r){
      if(r.status===401){msg.textContent='토큰이 맞지 않습니다';list.textContent='';return null;}
      return r.json();
    }).then(function(d){
      if(!d)return;
      msg.textContent=d.items.length?'':'신고된 항목이 없습니다';
      list.textContent='';
      d.items.forEach(function(it){
        var li=document.createElement('li');
        var t=document.createElement('div');
        t.textContent=it.type+' '+it.id+' · 신고 '+it.reports+'건'+(it.hidden?' · 숨김':'');
        if(it.hidden)t.className='h';
        var c=document.createElement('div');c.textContent=it.content==null?'(삭제됨)':it.content;
        li.appendChild(t);li.appendChild(c);
        [['hide','숨기기'],['unhide','숨김 해제'],['delete','삭제']].forEach(function(a){
          var b=document.createElement('button');b.textContent=a[1];
          b.onclick=function(){
            if(a[0]==='delete'&&!confirm('정말 삭제할까요?'))return;
            var p='/admin/'+it.type+'/'+encodeURIComponent(it.id);
            api(a[0]==='delete'?'DELETE':'POST',a[0]==='delete'?p:p+'/'+a[0]).then(load);
          };
          li.appendChild(b);
        });
        list.appendChild(li);
      });
    });
  }
  document.getElementById('go').onclick=load;
  if(tok.value)load();
})();
</script></body></html>`;
