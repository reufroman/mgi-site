// Connection Cash: one place for the amounts and the program rules.
// Source: Jesse Hoeye's program sheet (Gmail 1a1793d39c5bb5c6, Oct 26, 2026) and
// the referral terms on /specials/ card 07 (src/data/holiday-specials.mjs).
// Change an amount here and the page shows it. Also update card 07 and its test.
export const rewards = Object.freeze([
  {purchase: '$10,000 to $19,999', reward: '$200'},
  {purchase: '$20,000 or more', reward: '$300'},
]);

export const rules = Object.freeze({
  trigger: 'The reward is paid after the person you refer signs, the system is installed, and they pay in full.',
  floor: 'Systems under $10,000 do not qualify.',
  timing: 'There is no set payout timeline.',
  reviews: 'A reward is never tied to a review.',
});

export const phoneNote = 'Questions about a referral? Call MGI.';
