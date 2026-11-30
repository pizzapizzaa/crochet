/*
 * The handful of facts about the shop itself.
 *
 * Contact, the policy pages and the packing slip all need to state the same
 * address, the same number and the same promises. Kept here so that when the
 * workshop moves or the dispatch window changes, it changes in one file rather
 * than in whichever pages somebody remembers to look at.
 */

export const SHOP_NAME = 'ZippyZack';
export const SHOP_DOMAIN = 'zippyzack.com';

export const SHOP_ADDRESS = ['96/114 Dang Thuy Tram', 'Binh Loi Trung', 'Vietnam'];
export const SHOP_PHONE = '+84 902 672 192';
export const SHOP_EMAIL = 'zippyzack@proton.me';

export const BANK_TRANSFER_DETAILS = {
  bankName: 'Wise',
  currency: 'USD',
  accountName: 'Placeholder account holder',
  accountNumber: 'Details coming soon',
  routingNumber: 'Details coming soon',
  swiftBic: 'Details coming soon',
} as const;

/*
 * The Materials catalogue (/store and its product pages) lists the loose yarn
 * and tools that kits are built from. Nothing there can be bought on its own,
 * which shoppers found confusing, so it is switched off: the nav drops the
 * link, and both routes send people on to the kits instead. The pages are
 * still in the codebase. Set this to true to bring them back.
 */
export const SHOW_MATERIALS_PAGE = false;

/*
 * The Request a product form. It depends on the email integration, which is
 * not finished, so it is off: every link to it is dropped, /request-product
 * sends people home, and the endpoint behind the form answers 404. Set this
 * to true once the emails are going out.
 */
export const SHOW_REQUEST_PRODUCT = false;

/** Where "browse the shop" links go: the catalogue a shopper can buy from. */
export const SHOP_HOME = '/bundles';

/** Dial-able form of the number — spaces are for reading, not for phones. */
export const SHOP_PHONE_HREF = `tel:${SHOP_PHONE.replace(/\s/g, '')}`;

/*
 * The delivery promises the storefront makes. These are quoted on the shipping
 * page and on the receipt, so they are numbers rather than prose: a change here
 * changes what the customer is told everywhere at once.
 */
export const DISPATCH_DAYS = { min: 1, max: 3 };
export const DELIVERY_DAYS = {
  vietnam: { min: 2, max: 5 },
  international: { min: 10, max: 21 },
};

/** How long a customer has to tell us something is wrong. */
export const RETURNS_WINDOW_DAYS = 14;

/**
 * How long an unpaid checkout is held before it is swept away.
 *
 * The deadline gives customers time to make a bank transfer while ensuring
 * unpaid orders do not remain open indefinitely.
 */
export const PAYMENT_WINDOW_MINUTES = Number(
  import.meta.env.PAYMENT_WINDOW_MINUTES ?? 60 * 24,
);
