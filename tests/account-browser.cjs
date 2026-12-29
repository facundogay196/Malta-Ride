// Execute against the disposable stack started by scripts/dev.mjs. Never use hosted accounts.
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const origin='http://127.0.0.1:5173',api='http://127.0.0.1:55321';

(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:390,height:810},timezoneId:'Europe/Malta',serviceWorkers:'block'});
    page.setDefaultTimeout(9000);
    const errors=[],calls=[];
    const sdk=fs.readFileSync(path.resolve(path.dirname(require.resolve('@supabase/supabase-js')),'../umd/supabase.js'),'utf8');
    const leaflet=path.dirname(require.resolve('leaflet'));
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin||url.origin===api){
        if(url.pathname.startsWith('/rest/v1/')) calls.push(path.basename(url.pathname));
        return route.continue();
      }
      if(url.host==='cdn.jsdelivr.net')return route.fulfill({contentType:'application/javascript',body:sdk+'\nexport const createClient=window.supabase.createClient;'});
      if(url.host==='unpkg.com')return route.fulfill({path:path.join(leaflet,path.basename(url.pathname)),headers:{'Access-Control-Allow-Origin':'*'}});
      return route.abort();
    });
    page.on('pageerror',err=>errors.push(err.message));
    const email=randomUUID()+'@example.com',password=randomUUID();
    async function submit(){
      await page.fill('input[name=email]',email);
      await page.fill('input[name=password]',password);
      await page.click('#af button:not([type=button])');
    }
    await page.goto(origin+'/#/auth');
    await page.click('#sw');
    await page.fill('input[name=name]','Browser');
    await submit();
    await page.waitForSelector('#profile-form');
    assert.ok(await page.locator('#out').isVisible());
    assert.ok(await page.locator('#profile-form input[type=file]').evaluate(el=>el.required));
    assert.ok(await page.locator('#menu-links').isHidden());
    await page.click('#menu-toggle');
    assert.equal(await page.locator('#nav #out').count(),0);
    await page.click('a[href="#/trips"]');
    await page.waitForSelector('h1:text("My rides")');
    await page.click('#menu-toggle');
    await page.click('#inbox');
    await page.waitForSelector('.chat-list');
    // Suspend just the new synthetic user in the local database while the chat is open.
    const changed=execFileSync('docker',['exec','-i','malta-ride-sandbox-db-1','psql','-XqAt','-U','postgres','-v','ON_ERROR_STOP=1'],
      {input:"update public.profiles set status='suspended' where id=(select id from auth.users where email='"+email+"') returning 1;",encoding:'utf8'});
    assert.equal(changed.trim(),'1');
    async function expectBlocked(action){
      const logout=page.waitForResponse(r=>r.url().startsWith(api+'/auth/v1/logout') && r.request().method()==='POST');
      await action();
      await page.waitForSelector('h1:text("Cuenta bloqueada")');
      assert.ok((await logout).ok());
      assert.equal((await page.locator('body').innerText()).trim(),'Cuenta bloqueada');
      assert.equal(await page.locator('dialog[open], #nav a, article, form').count(),0);
    }
    await expectBlocked(()=>page.evaluate(()=>window.dispatchEvent(new Event('focus'))));
    await page.goto(origin+'/?blocked=1#/auth');
    await page.waitForSelector('#af');
    calls.length=0;
    await expectBlocked(submit);
    assert.deepEqual([...new Set(calls)],['account_access']);
    assert.deepEqual(errors,[]);
    console.log('Chrome and Supabase Auth OK: suspension while logged in, sign-out and blocked sign-in.');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1;});
