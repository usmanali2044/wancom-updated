import { Prisma } from '@prisma/client';

type Discount = Pick<Prisma.PackageDiscountGetPayload<object>,
  'id' | 'name' | 'type' | 'value' | 'isActive' | 'startsAt' | 'endsAt'>;

export type BillingDiscount = Pick<Discount, 'id' | 'name' | 'type'> & { value: number };

export function discountPaisa(price: number, discount: BillingDiscount | null) {
  const base = Math.round(price * 100);
  const amount = discount?.type === 'percentage'
    ? Math.round(base * (discount.value / 100))
    : Math.round((discount?.value ?? 0) * 100);
  return Math.max(0, Math.min(base, amount));
}

export function packageDiscount(price: number, offers: Discount[], assigned?: Discount | null) {
  const now = new Date();
  const eligible = (offer: Discount) => offer.isActive &&
    (!offer.startsAt || offer.startsAt <= now) && (!offer.endsAt || offer.endsAt >= now);
  const toBilling = ({ id, name, type, value }: Discount): BillingDiscount =>
    ({ id, name, type, value: Number(value) });

  if (assigned && eligible(assigned)) return toBilling(assigned);
  return offers.filter(eligible).map(toBilling)
    .filter((offer) => discountPaisa(price, offer) > 0)
    .sort((a, b) => discountPaisa(price, b) - discountPaisa(price, a) || a.id - b.id)[0] ?? null;
}

export function planPrice(price: number, offer: BillingDiscount | null) {
  const savings = discountPaisa(price, offer);
  return {
    pricePkr: price,
    netPricePkr: (Math.round(price * 100) - savings) / 100,
    discount: offer && savings > 0 ? { type: offer.type, value: offer.value, amountPkr: savings / 100 } : null,
  };
}

export function subscriberPackagePrice(
  pkg: { id: number; pricePkr: Prisma.Decimal; discounts: Discount[] },
  assigned: (Discount & { packageId: number }) | null,
  connection?: { activatedAt: Date | null; monthlyPricePkr: Prisma.Decimal; quotedOffer: Prisma.JsonValue } | null,
) {
  const pending = connection && !connection.activatedAt;
  const price = Number(pending ? connection.monthlyPricePkr : pkg.pricePkr);
  const quote = pending ? connection.quotedOffer as { discount: BillingDiscount | null } | null : null;
  const offer = quote ? quote.discount : packageDiscount(price, pkg.discounts, assigned?.packageId === pkg.id ? assigned : null);
  return { price, offer };
}
