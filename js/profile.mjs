import {makePortrait} from './portrait.mjs';

export const firstName=value=>String(value??'').normalize('NFKC').trim().match(/^\p{L}[\p{L}'’-]*/u)?.[0]||'Member';

function portrait(photo,name){
  const node=document.createElement('span');
  node.className='portrait';
  if(photo){
    const image=document.createElement('img');
    image.alt='';
    image.src='data:image/jpeg;base64,'+photo;
    node.append(image);
  }else node.textContent=firstName(name).slice(0,1).toUpperCase();
  return node;
}

function reviewCard(row){
  const card=document.createElement('article');
  card.className='review-card';
  card.innerHTML=`<a class="review-person">
    <span class="review-avatar"><span class="trip-badge" title="Completed ride" aria-label="Completed ride">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="white" stroke-width="1.5" d="M12 1 22 6v5q0 7-10 12Q2 18 2 11V6Z"/><path stroke="white" stroke-width="2" fill="none" d="m7 11 3 3 7-6"/></svg>
    </span></span><strong></strong><svg class="review-arrow" viewBox="0 0 16 24" aria-hidden="true"><path d="m3 3 9 9-9 9" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="3"/></svg></a>
    <h3></h3><p></p><small></small>`;
  const name=firstName(row.author);
  const link=card.querySelector('a');
  link.href='#/reviews/'+encodeURIComponent(row.author_ref);
  link.setAttribute('aria-label','View reviews for '+name);
  link.querySelector('.review-avatar').prepend(portrait(row.photo,name));
  link.querySelector('strong').textContent=name;
  card.querySelector('h3').textContent=row.verdict;
  card.querySelector('p').textContent=row.body||'';
  card.querySelector('small').textContent=row.month_label;
  return card;
}

export function showReviews(container,supabase,params,signal){
  let offset=0;
  const more=document.createElement('button');
  more.className='btn ghost sm';
  more.type='button';
  container.replaceChildren(more);
  more.onclick=async()=>{
    more.disabled=true;
    more.textContent='Loading reviews…';
    const {data,error}=await supabase.rpc('review_cards',{...params,p_offset:offset}).abortSignal(signal);
    if(signal.aborted||!more.isConnected) return;
    more.disabled=false;
    if(error){more.textContent='Retry loading reviews';return;}
    if(!data.length&&!offset){container.textContent='No reviews yet.';return;}
    for(const row of data.slice(0,10)) more.before(reviewCard(row));
    offset+=10;
    more.textContent='More reviews';
    more.hidden=data.length<=10;
  };
  more.click();
}

export function profileView(root,signal,{profile,supabase,saved,logout,toast,fail}){
  root.innerHTML=`<div class="page profile-page"><h1>My profile</h1>
    <form class="card stack" id="profile-form">
      <div class="portrait-preview"></div>
      <label>First name<input name="first" autocomplete="given-name" required maxlength="40"></label>
      <label>Profile photo (required)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <small class="mut">Use a clear, well-lit photo of your face only. Your face is checked on this device. Your first name and photo appear with your reviews for signed-in members.</small>
      <span class="photo-status" role="status"></span>
      <button class="btn" type="submit">Save profile</button>
    </form>
    <h2>My reviews</h2><section class="review-list"></section>
    <button class="btn bad" id="out" type="button">Log out</button></div>`;
  const form=root.querySelector('#profile-form'),file=form.elements.photo,first=form.elements.first;
  const preview=root.querySelector('.portrait-preview'),submit=form.querySelector('button'),status=form.querySelector('.photo-status');
  first.value=firstName(profile.name);
  file.required=!profile.photo;
  preview.replaceChildren(portrait(profile.photo,profile.name));
  let photo=null,version=0;
  if(!profile.photo) status.textContent='Add a photo before offering a ride, booking a seat or leaving a review.';
  file.onchange=async()=>{
    const current=++version;
    photo=null;
    const chosen=file.files[0];
    submit.disabled=!!chosen;
    preview.replaceChildren(portrait(profile.photo,profile.name));
    status.textContent=chosen?'Checking photo…':'';
    if(!chosen) return;
    try {
      const result=await makePortrait(chosen);
      if(signal.aborted||current!==version) return;
      photo=result;
      preview.replaceChildren(portrait(photo,first.value));
      status.textContent='Check your photo above before saving.';
    } catch(error){
      if(signal.aborted||current!==version) return;
      file.value='';
      status.textContent=error.message;
    }finally{if(current===version) submit.disabled=false;}
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(submit.disabled) return;
    const name=first.value.normalize('NFC').trim();
    if(!/^\p{L}[\p{L}'’-]*$/u.test(name)) return toast('Enter your first name only.','error');
    if(!photo&&!profile.photo) return toast('Choose a clear profile photo.','error');
    submit.disabled=file.disabled=true;
    const {data,error}=await supabase.rpc('save_profile',{p_name:name,p_photo:photo}).abortSignal(signal);
    if(signal.aborted) return;
    submit.disabled=file.disabled=false;
    if(error) return fail(error);
    saved(data);
    toast('Profile saved.','success');
  };
  root.querySelector('#out').onclick=logout;
  showReviews(root.querySelector('.review-list'),supabase,{p_ref:profile.ref},signal);
}

export function reviewForm(signal){
  const dialog=document.createElement('dialog');
  dialog.className='review-dialog';
  dialog.innerHTML=`<form method="dialog" class="stack"><h2>Review your ride</h2>
    <label>Rating<select name="score" required><option value="">Choose a rating</option>
      <option value="5">Excellent</option><option value="4">Very good</option><option value="3">Good</option>
      <option value="2">Fair</option><option value="1">Poor</option></select></label>
    <label>Comment (optional)<textarea name="body" rows="3" maxlength="500" placeholder="How was your ride?"></textarea></label>
    <small class="mut">Signed-in members will see your first name, photo, rating, comment and month. Leave out surnames and contact details.</small>
    <div class="acts"><button class="btn" value="save">Publish review</button>
      <button class="btn ghost" value="cancel" formnovalidate>Cancel</button></div></form>`;
  document.body.append(dialog);
  const close=()=>dialog.close('cancel');
  signal.addEventListener('abort',close,{once:true});
  dialog.showModal();
  return new Promise(resolve=>dialog.onclose=()=>{
    signal.removeEventListener('abort',close);
    const fields=new FormData(dialog.querySelector('form'));
    dialog.remove();
    resolve(dialog.returnValue==='save'?{stars:Number(fields.get('score')),comment:fields.get('body').trim()||null}:null);
  });
}
