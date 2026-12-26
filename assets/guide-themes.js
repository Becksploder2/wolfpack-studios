"use strict";
(()=>{
  const root=document.querySelector(".epg-shell"), selector=document.getElementById("epg-theme");
  if(!root||!selector)return;
  const themes=new Set(Array.from(selector.options,o=>o.value));
  let value="wolfpack";
  try{const saved=localStorage.getItem("wptvGuideTheme");if(themes.has(saved))value=saved;}catch{}
  selector.value=value;root.dataset.theme=value;
  selector.addEventListener("change",()=>{
    if(!themes.has(selector.value))return;
    root.dataset.theme=selector.value;
    try{localStorage.setItem("wptvGuideTheme",selector.value);}catch{}
  });
})();
