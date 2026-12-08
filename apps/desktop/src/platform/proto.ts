/**
 * True only in the browser prototype (`pnpm proto`, docs/dev/prototype.md), whose page script sets
 * `window.__THOTH_PROTO__`. Mock-up screens that are not finished show behind it, never in the app.
 */
export const isProto = (win: Window = window): boolean => win.__THOTH_PROTO__ === true;
