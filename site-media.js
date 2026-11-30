(() => {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4000);
  window.siteMediaReady=fetch('/api/site',{cache:'no-store',signal:controller.signal}).then(response=>response.ok?response.json():null).then(data=>{
    if(!data)return;
    for(const [id,url]of Object.entries(data.products||{})){
      if(!/^\/api\/site\?action=image&id=[a-f0-9-]{36}$/.test(url))continue;
      document.querySelectorAll('.flavor-photo[data-flavor="'+CSS.escape(id)+'"]').forEach(photo=>{
        photo.dataset.customImage='true';const image=photo.querySelector('.flavor-bottle>img:not(.flavor-ingredients)');image.dataset.src=url;if(image.hasAttribute('src'))image.src=url;
        const ingredient=photo.querySelector('.flavor-ingredients');if(ingredient)ingredient.hidden=true;
      });
    }
    document.querySelectorAll('[data-video]').forEach((card,index)=>{const id=data.videos?.[index];if(!/^[\w-]{11}$/.test(id||''))return;card.dataset.video=id;const image=card.querySelector('.video-open img');if(image)image.src='https://i.ytimg.com/vi/'+id+'/hqdefault.jpg'});
  }).catch(()=>{}).finally(()=>clearTimeout(timer));
})();
