import {isProduction, localConfig} from './environment.mjs';

async function environment() {
  if (isProduction(location)) {
    // Public browser key. RLS and RPC permissions protect production data.
    return {url:'https://lzmmoyunjvetdjrwijtv.supabase.co', key:'sb_publishable_fzzA_finQ0XZLI8d8EajhA_vLU96NPn'};
  }
  if (location.origin === 'http://127.0.0.1:5173') {
    try {
      const response=await fetch('./dev-config.json',{cache:'no-store',redirect:'error'});
      if (response.ok) return localConfig(await response.json());
    } catch { /* Fail closed. Never fall back to the hosted project. */ }
  }
  document.querySelector('#app').textContent='Development is isolated. Start the local server with node scripts/dev.mjs.';
  throw new Error('No matching Malta Ride environment.');
}
export const {url:SUPABASE_URL, key:SUPABASE_ANON_KEY}=await environment();
