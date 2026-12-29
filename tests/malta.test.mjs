import test from 'node:test';
import assert from 'node:assert/strict';
import {instants,day,nextDay,clockChange} from '../js/malta.mjs';
test('Malta date rolls over independently of the phone',()=>{
  assert.equal(day(new Date('2026-07-01T22:15Z')),'2026-07-02');
  assert.equal(day(new Date('2026-01-01T22:15Z')),'2026-01-01');
});
test('Spring gap and autumn fold',()=>{
  assert.deepEqual(instants('2026-03-29','02:30'),[]);
  assert.deepEqual(instants('2026-10-25','02:30').map(x=>x.toISOString()),['2026-10-25T00:30:00.000Z','2026-10-25T01:30:00.000Z']);
  for(const [date,hours] of [['2026-03-29',23],['2026-10-25',25]])
    assert.equal((instants(nextDay(date))[0]-instants(date)[0])/3600000,hours);
});

test('notice only on the local transition date',()=>{
  assert.match(clockChange('2027-03-28'),/forward/);
  assert.match(clockChange('2027-10-31'),/back/);
  assert.equal(clockChange('2027-10-30'),'');
  assert.equal(clockChange(''),'');
  assert.equal(clockChange(day(new Date('2027-10-30T22:30:00Z'))),clockChange('2027-10-31'));
});
