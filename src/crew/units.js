/** 310k or 1.2M, because nobody reads seven digits. */
export const count = (n) => (n < 1000 ? String(Math.round(n)) : n < 999_500 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`);
export const money = (n) => `$${n.toFixed(2)}`;
