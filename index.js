/**
 * Host half of the DeepSeek answer-cost bundle.
 *
 * The estimate needs only data the browser already holds: the per-Turn token
 * buckets and the route that produced them. So the Host registers nothing and
 * the Client module owns the rendering.
 */
export function apply() {}
