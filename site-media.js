(() => {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  const imageUrl=id=>'/api/site?action=image&id='+id;
  window.siteMediaReady=fetch('/api/site',{cache:'no-store',signal:controller.signal}).then(response=>response.ok?response.json():null).then(data=>{
    if(!data)return;
    const track=document.querySelector('.flavor-grid'),template=track?.querySelector('.flavor')?.cloneNode(true);
    for(const id of data.removedProducts||[])document.querySelectorAll('.flavor-photo[data-flavor="'+CSS.escape(id)+'"]').forEach(photo=>photo.closest('.flavor').remove());
    for(const [id,name]of Object.entries(data.names||{}))document.querySelectorAll('.flavor-photo[data-flavor="'+CSS.escape(id)+'"]').forEach(photo=>{
      const card=photo.closest('.flavor');card.setAttribute('aria-label',name);card.querySelector('h3').textContent=name;photo.querySelector('.flavor-bottle>img').alt='Kombuchá '+name;const cta=card.querySelector('.flavor-cta');cta.setAttribute('aria-label','Fale conosco sobre '+name);const url=new URL(cta.href);url.searchParams.set('text','Olá! Vim pelo site e gostaria de mais informações sobre o kombuchá '+name+'.');cta.href=url.href;
    });
    for(const [id,url]of Object.entries(data.products||{})){
      if(!/^\/api\/site\?action=image&id=[a-f0-9-]{36}$/.test(url))continue;
      document.querySelectorAll('.flavor-photo[data-flavor="'+CSS.escape(id)+'"]').forEach(photo=>{
        photo.dataset.customImage='true';const image=photo.querySelector('.flavor-bottle>img:not(.flavor-ingredients)');image.dataset.src=url;if(image.hasAttribute('src'))image.src=url;
        const ingredient=photo.querySelector('.flavor-ingredients');if(ingredient)ingredient.hidden=true;
      });
    }
    for(const [id,description]of Object.entries(data.descriptions||{})){
      document.querySelectorAll('.flavor-photo[data-flavor="'+CSS.escape(id)+'"]').forEach(photo=>{photo.closest('.flavor').querySelector('.flavor-copy p').textContent=description});
    }
    for(const product of data.customProducts||[]){
      if(!template||!/^custom-[a-f0-9-]{36}$/.test(product.id)||!/^[a-f0-9-]{36}$/.test(product.image))continue;
      const card=template.cloneNode(true),photo=card.querySelector('.flavor-photo'),bottle=photo.querySelector('.flavor-bottle'),image=bottle.querySelector('img');
      card.setAttribute('aria-label',product.name);photo.dataset.flavor=product.id;photo.dataset.customImage='true';photo.removeAttribute('data-mask');photo.style.setProperty('--photo-light','#e5edda');photo.style.setProperty('--photo-dark','#c9dbc1');
      bottle.replaceChildren(image);image.removeAttribute('src');image.dataset.src=imageUrl(product.image);image.alt='Kombuchá '+product.name;
      card.querySelector('h3').textContent=product.name;card.querySelector('.flavor-copy p').textContent=product.description;
      const cta=card.querySelector('.flavor-cta');cta.dataset.whatsapp='produto-'+product.id;cta.dataset.cta='whatsapp-produto-'+product.id;cta.setAttribute('aria-label','Fale conosco sobre '+product.name);
      const url=new URL(cta.href);url.searchParams.set('text','Olá! Vim pelo site e gostaria de mais informações sobre o kombuchá '+product.name+'.');cta.href=url.href;track.append(card);
    }
    let count=0;
    document.querySelectorAll('[data-video]').forEach((card,index)=>{const id=data.videos?.[index];if(!/^[\w-]{11}$/.test(id||'')){card.remove();return}count++;card.dataset.video=id;const image=card.querySelector('.video-open img');if(image)image.src='https://i.ytimg.com/vi/'+id+'/hqdefault.jpg'});
    const gallery=document.querySelector('.video-break');if(gallery){gallery.hidden=!count;gallery.dataset.count=count}
  }).catch(()=>{}).finally(()=>clearTimeout(timer));
})();
