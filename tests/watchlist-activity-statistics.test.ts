import { observedOnlinePercent } from '../shared/watchlist-activity-timeline.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildActivityStatistics } from '../shared/watchlist-activity-statistics.js';
import type { ActivityInterval, WatchlistActivity } from '../shared/watchlist-activity.js';

const hour = 3_600_000;
const start = Date.UTC(2026, 9, 5); // Monday
const interval = (from: number, duration: number, status: ActivityInterval['status'], extras: Partial<ActivityInterval> = {}): ActivityInterval =>
  ({ id: 1, networkId: 'one', status, start: from, end: from + duration, arrival: false, transport: 'monitor', ...extras });
const data = (intervals: ActivityInterval[]): WatchlistActivity => ({ since: start, until: start + 30 * 24 * hour, networks: [], intervals });

test('heatmap measures connected share of observed time and keeps unknown cells empty', () => {
  const result = buildActivityStatistics(data([
    interval(start, hour / 2, 'online'), interval(start + hour / 2, hour / 2, 'offline'),
    interval(start + 7 * 24 * hour, hour, 'away'), interval(start, hour, 'offline', { networkId: 'two' }),
  ]), 'UTC');
  assert.equal(result.cells[0]!.observedMs, 2 * hour);
  assert.equal(result.cells[0]!.connectedMs, 1.5 * hour);
  assert.equal(result.cells[0]!.awayMs, hour);
  assert.equal(result.cells[1]!.observedMs, 0);
  assert.equal(result.observedDays, 2);
  assert.equal(result.typical, null);
});

test('timezone conversion handles fractional offsets and local day changes', () => {
  const result = buildActivityStatistics(data([interval(start + 23 * hour, hour, 'online')]), 'Asia/Kathmandu');
  assert.equal(result.cells[24 + 4]!.connectedMs, hour / 4);
  assert.equal(result.cells[24 + 5]!.connectedMs, hour * 3 / 4);
  assert.equal(result.observedDays, 1);
});

test('DST repeated hours accumulate elapsed time rather than losing an hour', () => {
  const from = Date.UTC(2026, 9, 25, 0);
  const result = buildActivityStatistics(data([interval(from, 2 * hour, 'online')]), 'Europe/Berlin');
  assert.equal(result.cells[6 * 24 + 2]!.connectedMs, 2 * hour);
});

test('statistics clip to the observation window and ignore arrivals before it', () => {
  const result = buildActivityStatistics(data([interval(start - hour, 2 * hour, 'online', { arrival: true })]), 'UTC');
  assert.equal(result.observedMs, hour);
  assert.equal(result.arrivals, 0);
});

test('typical times require repeated arrivals on separate days and at least seven observed days', () => {
  const rows = Array.from({ length: 7 }, (_, day) => interval(start + day * 24 * hour + 20 * hour, hour, 'online', { arrival: true }));
  const result = buildActivityStatistics(data(rows), 'UTC');
  assert.equal(result.typical?.hour, 20);
  assert.equal(result.typical?.count, 7);
  assert.equal(result.repeatedDays, 7);
  assert.equal(buildActivityStatistics(data(rows.slice(0, 3)), 'UTC').typical, null);
});

test('learning progress starts empty and still reports missing arrivals after seven observed days', () => {
  const empty = buildActivityStatistics(data([]), 'UTC');
  assert.equal(empty.observedDays, 0);
  assert.equal(empty.arrivals, 0);
  assert.equal(empty.repeatedDays, 0);
  const observed = buildActivityStatistics(data([interval(start, 7 * 24 * hour, 'offline')]), 'UTC');
  assert.equal(observed.observedDays, 7);
  assert.equal(observed.arrivals, 0);
  assert.equal(observed.repeatedDays, 0);
  assert.equal(observed.typical, null);
});

test('learning progress counts separate dates in the leading hour, not repeated connections on one date', () => {
  const rows = Array.from({ length: 5 }, (_, index) =>
    interval(start + 20 * hour + index * 10 * 60_000, 60_000, 'online', { arrival: true }));
  const result = buildActivityStatistics(data(rows), 'UTC');
  assert.equal(result.arrivals, 5);
  assert.equal(result.repeatedDays, 1);
  assert.equal(result.typical, null);
});

test('five accounts observing the same hour count as one hour and one arrival', () => {
  const rows = Array.from({ length: 5 }, (_, account) => [
    interval(start, hour, 'offline', { networkId: `account-${account}` }),
    interval(start + hour, hour, 'online', { networkId: `account-${account}`, arrival: true }),
  ]).flat();
  const result = buildActivityStatistics(data(rows), 'UTC');
  assert.equal(result.observedMs, 2 * hour);
  assert.equal(result.connectedMs, hour);
  assert.equal(result.arrivals, 1);
  assert.equal(result.cells[1]!.observedMs, hour);
  assert.equal(result.cells[1]!.connectedMs, hour);
});

test('online takes precedence over away and offline across connections', () => {
  const result = buildActivityStatistics(data([
    interval(start, 3 * hour, 'offline'),
    interval(start, 2 * hour, 'away', { networkId: 'two' }),
    interval(start, hour, 'online', { networkId: 'three' }),
  ]), 'UTC');
  assert.equal(result.observedMs, 3 * hour);
  assert.equal(result.connectedMs, 2 * hour);
  assert.equal(result.cells[0]!.awayMs, 0);
  assert.equal(result.cells[1]!.awayMs, hour);
  assert.equal(result.cells[2]!.connectedMs, 0);
  assert.equal(result.lastOnline, start + 2 * hour);
});

test('partially overlapping histories merge while truly unobserved gaps stay unknown', () => {
  const result = buildActivityStatistics(data([
    interval(start, 1.5 * hour, 'online'),
    interval(start + hour, hour, 'online', { networkId: 'two' }),
    interval(start + 3 * hour, hour, 'offline', { networkId: 'three' }),
  ]), 'UTC');
  assert.equal(result.observedMs, 3 * hour);
  assert.equal(result.connectedMs, 2 * hour);
  assert.equal(result.cells[2]!.observedMs, 0);
  assert.equal(result.cells[3]!.observedMs, hour);
});

test('delayed arrivals on another account and connection handoffs do not count again', () => {
  const rows = [
    interval(start, hour, 'offline'),
    interval(start + hour, hour, 'online', { arrival: true }),
    interval(start, 1.5 * hour, 'offline', { networkId: 'two' }),
    interval(start + 1.5 * hour, hour, 'online', { networkId: 'two', arrival: true }),
    interval(start, 2.5 * hour, 'offline', { networkId: 'three' }),
    interval(start + 2.5 * hour, hour, 'online', { networkId: 'three', arrival: true }),
  ];
  const forward = buildActivityStatistics(data(rows), 'UTC');
  const reverse = buildActivityStatistics(data([...rows].reverse()), 'UTC');
  assert.equal(forward.arrivals, 1);
  assert.equal(forward.connectedMs, 2.5 * hour);
  assert.deepEqual(reverse, forward);
});

test('a reconnect baseline is not an arrival even when another account observed offline', () => {
  const result = buildActivityStatistics(data([
    interval(start, 2 * hour, 'offline'),
    interval(start + hour, hour, 'online', { networkId: 'two' }),
  ]), 'UTC');
  assert.equal(result.arrivals, 0);
  assert.equal(result.connectedMs, hour);
});

test('watchlist estimate needs 24 observed hours and excludes gaps and duplicate observations', () => {
  assert.equal(observedOnlinePercent(data([interval(start, 23 * hour, 'online')])), null);
  const intervals = [
    interval(start - hour, 7 * hour, 'online'), interval(start, 6 * hour, 'online'),
    interval(start + 6 * hour, 6 * hour, 'away'), interval(start + 2 * 24 * hour, 12 * hour, 'offline'),
  ];
  assert.equal(observedOnlinePercent(data(intervals)), 50);
  assert.equal(observedOnlinePercent(data([interval(start, 24 * hour, 'offline')])), 0);
});

test('a brief online interval retains its share of observed time', () => {
  const day = 24 * hour;
  const online = 60_000;
  assert.equal(observedOnlinePercent(data([
    interval(start, online, 'online'),
    interval(start + online, day - online, 'offline'),
  ])), 100 * online / day);
});
