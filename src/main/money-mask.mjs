// The one money mask of the desk (CONTRACT-DESK 4.1 rule 2, M3; GATE-OPUS-P3P4 MF-1). Every string the desk speaks or shows in a
// bubble, and the merged "N things waiting" line, goes through maskMoney: an amount becomes "một khoản tiền".
//
// Ported from the push server's maskMoney (T-31-MOBILE-push-server d363672, src/push.mjs; its cases live in scripts/check-desk.mjs
// section 7), which passed the Opus gate: a currency word or sign before or after the number, thousand separators, the VN suffixes.
// Added for MF-1: đồng, đô (la), euro, "trăm nghìn", and a K/M multiplier before a unit ("1.2M VND"). A bare multiplier that is not
// money on its own ("5 m", "3 trăm người") is left alone; so are codes like "2k24" and "USDA".
const NUM = String.raw`\d[\d.,]*`;
const UNIT = String.raw`(?:đồng|đô(?:\s?la)?|vnđ|vnd|usd|euros?|eur|đ|₫|[$€])`;
const AMOUNT = String.raw`(?:trăm\s?(?:nghìn|ngàn)|triệu|tỷ|nghìn|ngàn|tr|k)`;   // money by itself after a number ("300 nghìn", "500k")
const MULT = String.raw`(?:trăm\s?(?:nghìn|ngàn)|trăm|triệu|tỷ|nghìn|ngàn|tr|k|m)`; // money only when a unit follows ("1.2M VND")
const END = String.raw`(?![\p{L}\p{N}])`;
const CURRENCY_FIRST = String.raw`(?:(?<![\p{L}\p{N}])(?:vnđ|vnd|usd|euros?|eur|đ)|(?:US)?[₫$€])\s?${NUM}(?:\s?(?:${AMOUNT}|m)${END})?`;
const NUMBER_FIRST = String.raw`${NUM}\s?(?:${MULT}\s?${UNIT}|${AMOUNT}|${UNIT})${END}`;
const MONEY_RE = new RegExp(`${CURRENCY_FIRST}|${NUMBER_FIRST}`, 'giu');
const MONEY_WORDS = 'một khoản tiền';

/** `text` with every money amount replaced by "một khoản tiền". Never throws; null/undefined give ''. */
export const maskMoney = (text) => String(text ?? '').replace(MONEY_RE, MONEY_WORDS);
