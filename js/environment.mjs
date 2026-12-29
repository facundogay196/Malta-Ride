export function isProduction(location) {
  return location.origin === 'https://facundogay196.github.io' &&
    location.pathname.startsWith('/Malta-Ride/');
}

export function localConfig(status) {
  if (status.API_URL !== 'http://127.0.0.1:55321' || status.ANON_KEY !== 'local-anonymous') {
    throw new Error('Expected the local Malta Ride Supabase instance on port 55321.');
  }
  return {url:status.API_URL, key:status.ANON_KEY};
}
