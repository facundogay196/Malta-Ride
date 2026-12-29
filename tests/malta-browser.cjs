// No external requests. Use the actual frontend and browser SDK with synthetic RPC responses.
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const origin='http://127.0.0.1:5173',api='http://127.0.0.1:55321';
const valletta={latitude:35.8997,longitude:14.5146,accuracy:5};

(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:390,height:810},timezoneId:'Europe/Malta',
      geolocation:valletta,permissions:['geolocation'],serviceWorkers:'block'});
    page.setDefaultTimeout(7500);
    const errors=[],remote=[],cursors=[];
    let details=0,unread=1,sent=0,guest=false,active=true,chatOpen=true;
    const calls=[],submitted=[];
    const photo=fs.readFileSync('tests/blank.jpeg.b64','utf8').trim();
    const departure_at=new Date(Date.now()+300000).toISOString();
    const ride={id:'ride',origin_id:'A',destination_id:'B',departure_at,remaining:1,status:'published',
      driver_name:'Daniel Smith',driver:{display_name:'Daniel Smith'}};
    const messages=[{id:'m1',mine:false,unread:true,body:'I am by the bus stop.',sent_at:departure_at,seq:1}];
    const sdk=fs.readFileSync(path.resolve(path.dirname(require.resolve('@supabase/supabase-js')),'../umd/supabase.js'),'utf8');
    const leaflet=path.dirname(require.resolve('leaflet'));
    await page.route('**/*',async route=>{
      const request=route.request(), url=new URL(request.url());
      if(url.origin===origin){
        if(url.pathname==='/dev-config.json')return route.fulfill({json:{API_URL:api,ANON_KEY:'local-anonymous'}});
        const file=path.resolve('.'+(url.pathname==='/'?'/index.html':url.pathname));
        if(!file.startsWith(process.cwd()+'/')||!fs.existsSync(file))return route.abort();
        return route.fulfill({path:file,contentType:file.endsWith('js')?'application/javascript':undefined});
      }
      if(url.host==='cdn.jsdelivr.net')return route.fulfill({contentType:'application/javascript',body:sdk+
        '\nexport const createClient = (...args) => {const sb=window.supabase.createClient(...args);sb.auth.getSession=async()=>({data:{session:'+
        (guest?'null':'{user:{id:"me"}}')+'}});sb.auth.onAuthStateChange=()=>{};return sb;};'});
      if(url.host==='unpkg.com')return route.fulfill({path:path.join(leaflet,path.basename(url.pathname)),headers:{'Access-Control-Allow-Origin':'*'}});
      if(url.origin!==api){
        if(url.host.endsWith('.supabase.co')) remote.push(url.host);
        return route.abort();
      }
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,GET,OPTIONS'};
      if(request.method()==='OPTIONS')return route.fulfill({headers});
      const args=request.postDataJSON()||{};
      calls.push(path.basename(url.pathname));
      let json=[];
      switch(path.basename(url.pathname)){
        case 'account_access':json=active;break;
        case 'my_profile':json={name:'First',ref:'12345678-0000-0000-0000-000000000001',photo};break;
        case 'locations':json=[{id:'A',locality_name:'Valletta',coordinates:'POINT(14.51 35.9)'},{id:'B',locality_name:'Sliema',coordinates:'POINT(14.5 35.91)'}];break;
        case 'search_rides':
          cursors.push(args.p_after_id);
          json=args.p_after_id?[{...ride,id:'last'}]:Array.from({length:21},(_,i)=>({...ride,id:'ride'+i}));
          break;
        case 'my_rides':json={driving:[{...ride,id:'driving',seats:2,bookings:[],
          meeting_point:{label:'Gate',coordinates:{type:'Point',coordinates:[14.5146,35.8997]}}}],
          riding:[{id:'abc',status:'accepted',lift:ride,has_chat:true},
            {id:'prior',status:'completed',rated:submitted.length>0,lift:{...ride,id:'past',
              status:'completed',ended_at:new Date().toISOString()}}]};break;
        case 'ratings':submitted.push(args);break;
        case 'review_cards':details++;json=[{author:'Tatiana Smith',author_ref:'12345678-0000-0000-0000-000000000002',
          photo,verdict:'Excellent',body:'Punctual and friendly',month_label:'Dec 2026'}];break;
        case 'chat_inbox':json=[{booking_id:'abc',origin_id:'A',destination_id:'B',departure_at,peer:'Daniel Smith',peer_role:'Driver',unread,can_send:chatOpen}];break;
        case 'chat_page':json=messages;break;
        case 'chat_mark':unread=+!args.p_read;messages.at(-1).unread=!!unread;break;
        case 'chat_send':sent++;messages.unshift({id:'m2',mine:true,unread:false,sent_at:departure_at,body:args.p_text,seq:2});break;
        case 'ride_gps':
          assert.equal(args.p_lat,valletta.latitude);
          assert.equal(args.p_accuracy,5);
          assert.equal(args.p_lng,valletta.longitude);
          json={near:1,total:1};break;
        case 'vehicles':json=[{id:'car',make:'Honda',model:'Jazz',seat_capacity:3,colour:'Blue'}];break;
      }
      return route.fulfill({headers,json});
    });
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await page.goto(origin+'/#/');
    await page.waitForSelector('summary');
    assert.equal(await page.locator('article').count(),20);
    assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),'Europe/Malta');
    await page.click('[data-next]');
    await page.waitForSelector('[data-ride="last"]');
    assert.equal(await page.locator('article').count(),1);
    await page.click('[data-prev]');
    await page.waitForSelector('[data-ride="ride0"]');
    assert.deepEqual(cursors,[null,'ride19',null]);
    await page.context().setOffline(true);
    await page.waitForSelector('#offline:visible');
    await page.context().setOffline(false);
    await page.waitForSelector('#offline',{state:'hidden'});
    await page.waitForSelector('summary');
    assert.equal(cursors.length,4);
    assert.equal(details,0);
    await page.click('summary');
    await page.waitForSelector('.review-card h3:text("Excellent")');
    assert.equal(await page.locator('.review-card strong').innerText(),'Tatiana');
    assert.equal(await page.locator('.review-card p').innerText(),'Punctual and friendly');
    assert.equal(await page.locator('.review-card small').innerText(),'Dec 2026');
    assert.ok(await page.locator('.review-list button').isHidden());
    assert.doesNotMatch(await page.locator('#app').innerText(),/Smith|★/);
    assert.equal(details,1);
    await page.click('#menu-toggle');
    assert.ok((await page.locator('#menu-links').boundingBox()).x>=0);
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#menu-links').isHidden());
    await page.click('#menu-toggle');
    await page.click('#inbox');
    await page.waitForSelector('.chat-row');
    assert.doesNotMatch(await page.locator('.chat-row').innerText(),/Smith/);
    assert.equal(await page.locator('[data-push]').count(),0);
    await page.click('.chat-row');
    assert.equal(await page.locator('[data-push]').count(),0);
    await page.waitForSelector('.bubble');
    await page.waitForTimeout(1000);
    assert.equal(unread,0);
    await page.fill('.composer input','My phone is 999');
    await page.click('.composer [type=submit]');
    assert.equal(sent,0);
    assert.match(await page.locator('.chat-status').innerText(),/numbers/);
    await page.fill('.composer input','Great, I can see you!');
    await page.click('.composer [type=submit]');
    await page.waitForSelector('.mine');
    assert.equal(sent,1);
    await page.click('[data-mark]');
    await page.waitForSelector('.chat-row [data-unread]:visible');
    assert.equal(unread,1);
    await page.click('.chat-row');
    await page.waitForSelector('.bubble');
    chatOpen=false;
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForSelector('.chat-locked');
    assert.equal(await page.locator('.bubble').count(),2);
    assert.equal(await page.locator('.composer').count(),0);
    await page.click('[data-close]');
    await page.click('#menu-toggle');
    await page.click('a[href="#/trips"]');
    const point=await page.locator('[data-lift=driving] a:text("View meeting point")').getAttribute('href');
    assert.ok(point.includes('mlat=35.8997&mlon=14.5146'));
    await page.click('[data-chat=abc]');
    await page.waitForSelector('.chat-locked');
    await page.waitForSelector('.bubble.mine');
    assert.equal(await page.locator('.composer').count(),0);
    await page.click('[data-close]');
    await page.click('[data-lift=past] [data-action=rate]');
    await page.selectOption('.review-dialog select','5');
    await page.fill('.review-dialog textarea','Friendly');
    await page.click('.review-dialog button[value=save]');
    await page.waitForSelector('[data-action=rate]',{state:'detached'});
    assert.deepEqual(submitted,[{booking_id:'prior',stars:5,comment:'Friendly'}]);
    await page.click('article [data-action="start"]');
    await page.waitForSelector('[data-location]:text("1/1 nearby")');
    await page.click('article [data-action="stop"]');
    active=false;
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForSelector('h1:text("Cuenta bloqueada")');
    await page.evaluate(()=>location.hash='#/offer');
    assert.equal((await page.locator('body').innerText()).trim(),'Cuenta bloqueada');
    calls.length=0;
    await page.goto(origin+'/?test=blocked#/messages');
    await page.waitForSelector('h1:text("Cuenta bloqueada")');
    assert.equal((await page.locator('body').innerText()).trim(),'Cuenta bloqueada');
    assert.deepEqual(calls,['account_access']);
    guest=true;
    await page.goto(origin+'/?test=guest#/');
    await page.waitForSelector('#lst b');
    assert.equal(await page.locator('summary,#inbox').count(),0);
    assert.deepEqual(errors,[]);
    assert.deepEqual(remote,[]);
    console.log('Malta mobile UI OK: pagination, offline, GPS, chat, reputation, guest, local isolation.');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1;});
