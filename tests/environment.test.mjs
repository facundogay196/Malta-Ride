import test from 'node:test';
import assert from 'node:assert/strict';
import {isProduction,localConfig} from '../js/environment.mjs';
test('only the exact Pages origin and repository can use production',()=>{
  assert.equal(isProduction(new URL('https://facundogay196.github.io/Malta-Ride/')),true);
  for(const url of ['http://localhost:5173/','http://127.0.0.1:5173/','file:///index.html',
    'https://facundogay196.github.io/other/','https://preview.example/Malta-Ride/'])
    assert.equal(isProduction(new URL(url)),false);
});
test('local config cannot use a cloud URL or expose the service key',()=>{
  assert.throws(()=>localConfig({API_URL:'https://example.supabase.co',ANON_KEY:'test'}));
  assert.throws(()=>localConfig({API_URL:'http://127.0.0.1:55321',ANON_KEY:'unexpected'}));
  assert.deepEqual(localConfig({API_URL:'http://127.0.0.1:55321',ANON_KEY:'local-anonymous',SERVICE_ROLE_KEY:'secret'}),
    {url:'http://127.0.0.1:55321',key:'local-anonymous'});
});
