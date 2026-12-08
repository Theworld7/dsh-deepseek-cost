/**
 * Browser half of the DeepSeek answer-cost bundle.
 *
 * One entry in `conversation.chat.assistant-actions`: the estimate for the
 * Turn that produced the finalized assistant message. The Turn's exact token
 * buckets and provider/model attribution come from the Chat snapshot's
 * `turn-tail` node, so the Host registers nothing and nothing leaves the page.
 *
 * The row is the completed-Turn action strip, so the badge sits beside the
 * shipped usage pill and clock. A list entry is placed between the copy and
 * branch controls in the DOM; `order: 1` on the badge moves it after the
 * usage/clock cluster, which is where the reading ends.
 */
window.__ModuleLoader__.load({
  id: 'dsh-deepseek-cost',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'deepseek-cost'

    const MESSAGES = {
      en: {
        'cost.label': 'this turn',
        'cost.title': '{hint}: {amount} | {model} · {tier}\nCache read {hit} tok, uncached input {uncached} tok, cache write {write} tok, output {output} tok\nPriced from the DeepSeek per-1M-token rates.',
        'cost.hint': 'Estimated token charge for this turn',
        'tier.peak': 'peak rate, holidays not excluded',
        'tier.offPeak': 'off-peak rate',
      },
      zh: {
        'cost.label': '本轮',
        'cost.title': '{hint}：{amount}｜{model} · {tier}\n缓存读取 {hit} tok、未缓存输入 {uncached} tok、缓存写入 {write} tok、输出 {output} tok\n按 DeepSeek 每百万 tokens 价目折算。',
        'cost.hint': '本轮 token 折算金额（估算，不含搜索、文件解析等按次费用）',
        'tier.peak': '高峰价（未扣节假日）',
        'tier.offPeak': '空闲价',
      },
    }

    /* ---- pure cost model (extracted by tests/cost.test.mjs) ---- */
    /*
     * DeepSeek publishes one price for the peak window and half of it off-peak.
     * Values are CNY per 1M tokens, as [off-peak, peak]. Source:
     * https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
     */
    const FLASH = { hit: [0.02, 0.04], miss: [1, 2], output: [4, 8] }
    const PRO = { hit: [0.15, 0.3], miss: [4.5, 9], output: [13.5, 27] }
    const PRICES = {
      'deepseek-flash': FLASH,
      'deepseek-v4-flash': FLASH,
      'deepseek-v4-flash-vision-exp': FLASH,
      'deepseek-v4-pro': PRO,
    }

    /**
     * Prices are billed on Beijing wall-clock time: peak is 09:00-12:00 and
     * 14:00-18:00 on weekdays, off-peak otherwise. Chinese public holidays are
     * treated as weekdays here, so a holiday peak window is counted as peak.
     */
    const BEIJING = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })

    const PEAK_WINDOWS = [[9 * 60, 12 * 60], [14 * 60, 18 * 60]]

    /** @param {number} ms - epoch milliseconds. @returns {boolean} peak pricing applies. */
    function isPeak(ms) {
      if (!Number.isFinite(ms)) return false
      const parts = BEIJING.formatToParts(new Date(ms))
      const value = type => parts.find(part => part.type === type)?.value ?? ''
      const weekday = value('weekday')
      if (weekday === 'Sat' || weekday === 'Sun') return false
      const minutes = Number(value('hour')) * 60 + Number(value('minute'))
      return PEAK_WINDOWS.some(([start, end]) => minutes >= start && minutes < end)
    }

    /** @param {string} model - route model id. @returns {object|undefined} its price group. */
    function priceGroupOf(model) {
      return typeof model === 'string' ? PRICES[model.toLowerCase()] : undefined
    }

    /**
     * Cost of one completed Turn from its exact buckets.
     * @param {object} usage - TurnTokenUsage.
     * @param {number} at - epoch ms used to pick the price tier.
     * @returns {{amount:number, tier:number, hit:number, uncached:number, write:number, output:number, models:string[]}|undefined}
     */
    function estimateCost(usage, at) {
      if (usage === undefined || usage === null) return undefined
      const routes = Array.isArray(usage.routes) ? usage.routes : []
      if (routes.length === 0) return undefined
      let group
      for (const route of routes) {
        if (typeof route?.provider !== 'string' || !route.provider.toLowerCase().startsWith('deepseek')) return undefined
        const candidate = priceGroupOf(route.model)
        if (candidate === undefined) return undefined
        if (group === undefined) group = candidate
        else if (group !== candidate) return undefined
      }
      const tier = isPeak(at) ? 1 : 0
      const count = value => typeof value === 'number' && Number.isFinite(value) ? value : 0
      const output = count(usage.outputTokens)
      const uncached = count(usage.uncachedInputTokens)
      let hit = typeof usage.cacheReadTokens === 'number' ? usage.cacheReadTokens : undefined
      let write = typeof usage.cacheWriteTokens === 'number' ? usage.cacheWriteTokens : undefined
      // An absent optional bucket is recovered from the exact prompt remainder:
      // when only one of the two is known the remainder is the other one, and
      // when both are unknown the remainder is billed as miss (upper bound).
      const prompt = typeof usage.totalTokens === 'number' ? Math.max(0, usage.totalTokens - output) : undefined
      if (prompt !== undefined) {
        if (hit === undefined && write === undefined) write = Math.max(0, prompt - uncached)
        else if (hit === undefined) hit = Math.max(0, prompt - uncached - write)
        else if (write === undefined) write = Math.max(0, prompt - uncached - hit)
      }
      if (hit === undefined) hit = 0
      if (write === undefined) write = 0
      // DeepSeek bills a cache write at the cache-miss rate.
      const miss = uncached + write
      const amount = (hit * group.hit[tier] + miss * group.miss[tier] + output * group.output[tier]) / 1e6
      return { amount, tier, hit, uncached, write, output, models: routes.map(route => route.model) }
    }

    /**
     * @param {number} amount - CNY.
     * @returns {string} display text: `≈¥` estimate, a `<` bound below one hundredth of a yuan, or `¥0`.
     */
    function formatYuan(amount) {
      if (!(amount > 0)) return '¥0'
      if (amount < 0.0001) return '<¥0.0001'
      if (amount < 1) {
        // Four decimals keep small charges readable; trailing zeros beyond two
        // decimals are dropped so a half-yuan reads as ¥0.50, not ¥0.5000.
        const fixed = amount.toFixed(4).replace(/0+$/, '')
        return `≈¥${fixed.length - fixed.indexOf('.') >= 3 ? fixed : fixed.padEnd(fixed.indexOf('.') + 3, '0')}`
      }
      if (amount < 100) return `≈¥${amount.toFixed(2)}`
      return `≈¥${Math.round(amount).toLocaleString('en-US')}`
    }

    /** @param {number} count - tokens. @returns {string} grouped digits. */
    function formatCount(count) {
      return Number(count).toLocaleString('en-US')
    }

    /** Snapshot-indexed map from assistant message id to its Turn-tail data. */
    const tailIndexes = new WeakMap()

    /** @param {object} snapshot - ChatSnapshot. @returns {Map<string, object>} index for that snapshot. */
    function tailIndexOf(snapshot) {
      let index = tailIndexes.get(snapshot)
      if (index !== undefined) return index
      index = new Map()
      for (const node of snapshot.nodes.values()) {
        if (node.kind !== 'turn-tail') continue
        const id = node.data?.closing?.finalNode?.messageId
        if (typeof id === 'string' && id !== '') index.set(id, node.data)
      }
      tailIndexes.set(snapshot, index)
      return index
    }
    /* ---- end pure cost model ---- */

    /** Fallback reader for an assembly that does not bind the Chat snapshot Hook. */
    function useNoChat() {
      return undefined
    }

    /**
     * The badge for one finalized answer.
     * @param props - slot props: the durable message id, `useChat`, and `t`.
     * @returns the estimate, or nothing while the Turn's accounting or price is unavailable.
     */
    function CostBadge(props) {
      const { messageId, useChat, t } = props
      const readChat = typeof useChat === 'function' ? useChat : useNoChat
      const tail = readChat(snapshot => tailIndexOf(snapshot).get(messageId))
      const estimate = tail === undefined ? undefined : estimateCost(tail.tokenUsage, tail.time)
      if (estimate === undefined) return null
      const amount = formatYuan(estimate.amount)
      const title = t('cost.title', {
        hint: t('cost.hint'),
        amount,
        model: estimate.models.join(' / '),
        tier: t(estimate.tier === 1 ? 'tier.peak' : 'tier.offPeak'),
        hit: formatCount(estimate.hit),
        uncached: formatCount(estimate.uncached),
        write: formatCount(estimate.write),
        output: formatCount(estimate.output),
      })
      return h('span', {
        className: 'dscost-badge',
        role: 'note',
        title,
        'aria-label': title,
        'data-deepseek-cost': '',
      },
      h('span', { className: 'dscost-label' }, t('cost.label')),
      h('span', { className: 'dscost-amount' }, amount))
    }

    /** A slot entry that names a locale receives `t`; keep rendering if a build stops injecting it. */
    const localized = Component => props => h(Component, {
      ...props,
      t: typeof props.t === 'function' ? props.t : key => key,
    })

    const CSS = `
.dscost-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
  font-variant-numeric: tabular-nums;
  line-height: calc(24px + var(--dsh-content-font-delta, 0px));
  white-space: nowrap;
  /* The completed-Turn row places list entries between the copy and branch
     controls; this moves the badge after the usage/clock cluster instead. It
     relies on the list outlet rendering entries as direct flex children. */
  order: 1;
}

/* Separate the charge from the timestamp so the pair cannot read as
   "time approximately equals amount". */
.dscost-badge::before {
  content: '·';
  opacity: 0.55;
}

.dscost-label {
  color: var(--dsw-alias-label-tertiary);
}

.dscost-amount {
  color: var(--dsw-alias-label-secondary);
}

@media (max-width: 480px) {
  .dscost-badge {
    font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 2px);
  }
}
`

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: MESSAGES.en, zh: MESSAGES.zh }), 'deepseek-cost: dictionaries')

        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.deepseekCost = ''
          style.textContent = CSS
          document.head.append(style)
          return () => { style.remove() }
        }, 'deepseek-cost: styles')

        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'deepseek-cost',
          order: 50,
          locale: NS,
        }, localized(CostBadge)))
      },
    }
  },
})
