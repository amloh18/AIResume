import assert from 'node:assert/strict';
import { evaluateScheduleWindow } from '../src/lib/services/dailyAutoApplySchedule';

// Same-day window: 09:00 -> 18:00 in Asia/Kolkata (+05:30)
{
  const before = evaluateScheduleWindow('09:00', '18:00', 'Asia/Kolkata', new Date('2026-12-22T02:30:00Z')); // 08:00 IST
  assert.equal(before.inWindow, false);
  assert.equal(before.afterWindow, false);
  assert.equal(before.windowDateKey, '2026-12-22');

  const during = evaluateScheduleWindow('09:00', '18:00', 'Asia/Kolkata', new Date('2026-12-22T05:30:00Z')); // 11:00 IST
  assert.equal(during.inWindow, true);
  assert.equal(during.afterWindow, false);
  assert.equal(during.elapsedMins, 120);
  assert.equal(during.totalWindowMins, 540);
  assert.equal(during.remainingWindowMins, 420);

  const after = evaluateScheduleWindow('09:00', '18:00', 'Asia/Kolkata', new Date('2026-12-22T13:00:00Z')); // 18:30 IST
  assert.equal(after.inWindow, false);
  assert.equal(after.afterWindow, true);
  assert.equal(after.windowDateKey, '2026-12-22');
}

// Overnight window: 22:00 -> 06:00 in UTC
{
  const nightStart = evaluateScheduleWindow('22:00', '06:00', 'UTC', new Date('2026-12-22T23:00:00Z'));
  assert.equal(nightStart.inWindow, true);
  assert.equal(nightStart.afterWindow, false);
  assert.equal(nightStart.elapsedMins, 60);
  assert.equal(nightStart.windowDateKey, '2026-12-22');

  const nightSecondHalf = evaluateScheduleWindow('22:00', '06:00', 'UTC', new Date('2026-12-23T02:00:00Z'));
  assert.equal(nightSecondHalf.inWindow, true);
  assert.equal(nightSecondHalf.elapsedMins, 240);
  assert.equal(nightSecondHalf.windowDateKey, '2026-12-22');

  const morningAfter = evaluateScheduleWindow('22:00', '06:00', 'UTC', new Date('2026-12-23T08:00:00Z'));
  assert.equal(morningAfter.inWindow, false);
  assert.equal(morningAfter.afterWindow, true);
  assert.equal(morningAfter.windowDateKey, '2026-12-22');
}

// Invalid timezone falls back safely to UTC without throwing
{
  const invalidTz = evaluateScheduleWindow('09:00', '17:00', 'Invalid/Zone', new Date('2026-12-22T10:00:00Z'));
  assert.equal(invalidTz.inWindow, true);
  assert.equal(invalidTz.elapsedMins, 60);
}

console.log('verify-daily-auto-apply-window: 7 checks passed');
