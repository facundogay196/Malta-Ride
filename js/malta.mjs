const timeZone = 'Europe/Malta';
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
export const day = (date = new Date()) => calendar.format(date).slice(0,10);
export const nextDay = date => new Date(Date.parse(date+'T12:00Z')+86400000).toISOString().slice(0,10);
export const fmt = date => new Date(date).toLocaleString('en-GB', { timeZone, weekday:'short', day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZoneName:'short' });
// Round trip both Maltese offsets. The autumn fold has two valid instants.
export function instants(date,time='00:00') {
  return ['+02:00','+01:00'].map(offset=>new Date(date+'T'+time+offset))
    .filter(d=>Number.isFinite(+d) && calendar.format(d)===date+' '+time);
}

// Compare successive local midnights. Ordinary days need no notice.
export function clockChange(date) {
  if (!date) return '';
  const hours=(instants(nextDay(date))[0]-instants(date)[0])/3600000;
  if (hours===23) return 'Malta clocks move forward on this date. At 02:00 the time becomes 03:00.';
  if (hours===25) return 'Malta clocks move back on this date. At 03:00 the time becomes 02:00 again.';
  return '';
}
