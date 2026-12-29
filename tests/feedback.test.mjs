import test from 'node:test';
import assert from 'node:assert/strict';
import {friendlyError} from '../js/feedback.mjs';

test('unrecognised database and network details never become user messages',()=>{
  for (const err of [null, {}, {message:'column internal_id of relation vehicles does not exist'},
    {code: 'P0001', message:'raise exception in private.function at line 55', details:'sensitive'}]) {
    assert.deepEqual(friendlyError(err),['Something went wrong. Please try again.']);
  }
  assert.deepEqual(friendlyError({message:'Failed to fetch https://example.com/private'}),['Check your connection and try again.']);
});

test('failed login does not identify which credential was wrong',()=>{
  for(const error of [{code:'invalid_credentials'}, {message:'Invalid login credentials'}]){
    assert.deepEqual(friendlyError(error),['Incorrect email or password.', 'password']);
  }
});

test('a duplicate has a different explanation in each form',()=>{
  const error={code:'23505',message:'private table info'};
  assert.deepEqual(friendlyError(error,'vf'),['This plate is already registered.','registration']);
  assert.match(friendlyError(error,'booking')[0],/already requested/);
  assert.match(friendlyError(error,'rate')[0],/already rated/);
});
