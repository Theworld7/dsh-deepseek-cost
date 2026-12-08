/** Pure cost-model tests; the block under test is extracted from client.js itself. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const start = source.indexOf('/* ---- pure cost model')
const end = source.indexOf('/* ---- end pure cost model')
assert.ok(start > 0 && end > start, 'pure cost model markers are present')
const model = new Function(`${source.slice(start, end)}
return { estimateCost, formatYuan, formatCount, isPeak, priceGroupOf, tailIndexOf }`)()

const ROUTE = [{ provider: 'deepseek-account', model: 'deepseek-flash' }]

/** 2026-12-08 is a Tuesday; 02:00 UTC is 10:00 in Beijing. */
const BEIJING = (day, hour, minute = 0) => Date.UTC(2026, 11, day, hour - 8, minute)

function usage(overrides = {}, routes = ROUTE) {
  return {
    uncachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    routes,
    ...overrides,
  }
}

test('flash cache-hit tokens use the off-peak and peak hit prices', () => {
  const tokens = usage({ cacheReadTokens: 1_000_000, totalTokens: 1_000_000 })
  assert.equal(model.estimateCost(tokens, BEIJING(8, 20)).amount, 0.02)
  assert.equal(model.estimateCost(tokens, BEIJING(8, 10)).amount, 0.04)
})

test('flash miss and output prices differ by tier', () => {
  assert.equal(model.estimateCost(usage({ uncachedInputTokens: 1_000_000, totalTokens: 1_000_000 }), BEIJING(8, 20)).amount, 1)
  assert.equal(model.estimateCost(usage({ uncachedInputTokens: 1_000_000, totalTokens: 1_000_000 }), BEIJING(8, 10)).amount, 2)
  assert.equal(model.estimateCost(usage({ outputTokens: 1_000_000, totalTokens: 1_000_000 }), BEIJING(8, 20)).amount, 4)
  assert.equal(model.estimateCost(usage({ outputTokens: 1_000_000, totalTokens: 1_000_000 }), BEIJING(8, 10)).amount, 8)
})

test('deepseek-v4-pro uses its own price group', () => {
  const routes = [{ provider: 'deepseek-account', model: 'deepseek-v4-pro' }]
  const tokens = usage({ outputTokens: 1_000_000, totalTokens: 1_000_000 }, routes)
  assert.equal(model.estimateCost(tokens, BEIJING(8, 10)).amount, 27)
  assert.equal(model.estimateCost(tokens, BEIJING(8, 20)).amount, 13.5)
})

test('legacy flash names share the flash price group', () => {
  assert.equal(model.priceGroupOf('deepseek-v4-flash'), model.priceGroupOf('deepseek-flash'))
  assert.equal(model.priceGroupOf('deepseek-v4-flash-vision-exp'), model.priceGroupOf('deepseek-flash'))
})

test('cache writes are billed at the miss rate', () => {
  const tokens = usage({ uncachedInputTokens: 500_000, cacheWriteTokens: 500_000, totalTokens: 1_000_000 })
  const estimate = model.estimateCost(tokens, BEIJING(8, 20))
  assert.equal(estimate.amount, 1)
  assert.equal(estimate.write, 500_000)
})

test('an absent optional bucket is recovered from the exact prompt remainder', () => {
  // Both buckets absent: the unaccounted prompt is billed as miss (upper bound).
  const bothAbsent = usage({ uncachedInputTokens: 0, totalTokens: 1_000_000 })
  assert.equal(model.estimateCost(bothAbsent, BEIJING(8, 20)).amount, 1)
  // Cache write known to be zero, so the remainder must be cache read.
  const readAbsent = usage({ uncachedInputTokens: 0, cacheWriteTokens: 0, totalTokens: 1_000_000 })
  const estimate = model.estimateCost(readAbsent, BEIJING(8, 20))
  assert.equal(estimate.hit, 1_000_000)
  assert.equal(estimate.amount, 0.02)
  // Cache read known to be zero, so the remainder must be a cache write.
  const writeAbsent = usage({ uncachedInputTokens: 0, cacheReadTokens: 0, totalTokens: 1_000_000 })
  assert.equal(model.estimateCost(writeAbsent, BEIJING(8, 20)).write, 1_000_000)
})

test('peak windows follow Beijing weekday wall clock', () => {
  assert.equal(model.isPeak(BEIJING(8, 8, 59)), false)
  assert.equal(model.isPeak(BEIJING(8, 9)), true)
  assert.equal(model.isPeak(BEIJING(8, 11, 59)), true)
  assert.equal(model.isPeak(BEIJING(8, 12)), false)
  assert.equal(model.isPeak(BEIJING(8, 14)), true)
  assert.equal(model.isPeak(BEIJING(8, 17, 59)), true)
  assert.equal(model.isPeak(BEIJING(8, 18)), false)
  assert.equal(model.isPeak(BEIJING(12, 10)), false, 'Saturday is off-peak all day')
  assert.equal(model.isPeak(BEIJING(13, 10)), false, 'Sunday is off-peak all day')
  assert.equal(model.isPeak(Number.NaN), false)
})

test('unknown models and non-DeepSeek providers produce no estimate', () => {
  assert.equal(model.estimateCost(usage({ outputTokens: 10 }, [{ provider: 'deepseek-account', model: 'gpt-5' }]), BEIJING(8, 10)), undefined)
  assert.equal(model.estimateCost(usage({ outputTokens: 10 }, [{ provider: 'openai', model: 'deepseek-flash' }]), BEIJING(8, 10)), undefined)
  assert.equal(model.estimateCost(usage({ outputTokens: 10 }, []), BEIJING(8, 10)), undefined)
  assert.equal(model.estimateCost(undefined, BEIJING(8, 10)), undefined)
})

test('mixed price groups in one turn produce no estimate', () => {
  const routes = [
    { provider: 'deepseek-account', model: 'deepseek-flash' },
    { provider: 'deepseek-account', model: 'deepseek-v4-pro' },
  ]
  assert.equal(model.estimateCost(usage({ outputTokens: 10 }, routes), BEIJING(8, 10)), undefined)
})

test('mixed names from one price group still produce an estimate', () => {
  const routes = [
    { provider: 'deepseek-account', model: 'deepseek-flash' },
    { provider: 'deepseek-account', model: 'deepseek-v4-flash' },
  ]
  assert.ok(model.estimateCost(usage({ outputTokens: 1_000_000 }, routes), BEIJING(8, 20)) !== undefined)
})

test('yuan amounts are rounded to the cent', () => {
  assert.equal(model.formatYuan(0), '≈¥0.00')
  assert.equal(model.formatYuan(0.00005), '≈¥0.00')
  assert.equal(model.formatYuan(0.004), '≈¥0.00')
  assert.equal(model.formatYuan(0.01234), '≈¥0.01')
  assert.equal(model.formatYuan(0.014), '≈¥0.01')
  assert.equal(model.formatYuan(0.016), '≈¥0.02')
  assert.equal(model.formatYuan(0.5), '≈¥0.50')
  assert.equal(model.formatYuan(0.01), '≈¥0.01')
  assert.equal(model.formatYuan(12.346), '≈¥12.35')
  assert.equal(model.formatYuan(1234.5), '≈¥1,234.50')
  assert.equal(model.formatYuan(Number.NaN), '≈¥0.00')
})

test('token counts are grouped for the hover detail', () => {
  assert.equal(model.formatCount(1_234_567), '1,234,567')
})

test('the snapshot index maps finalized answer ids to their turn data', () => {
  const finalNode = seq => ({ seq, messageId: `m${seq}` })
  const tail = (turn, seq) => ({ kind: 'turn-tail', data: { turn, time: BEIJING(8, 20), closing: { finalNode: finalNode(seq) } } })
  const snapshot = {
    nodes: {
      values: () => [
        { kind: 'assistant-step', data: {} },
        tail(1, 10),
        { kind: 'turn-tail', data: { turn: 2, time: BEIJING(8, 20), closing: null } },
        tail(3, 30),
      ],
    },
  }
  const index = model.tailIndexOf(snapshot)
  assert.equal(index.get('m10').turn, 1)
  assert.equal(index.get('m30').turn, 3)
  assert.equal(index.size, 2, 'a Turn without a finalized answer contributes no entry')
  assert.equal(model.tailIndexOf(snapshot), index, 'the index is reused for the same snapshot')
})
