import { useQuery } from '@tanstack/react-query';
import { api } from './api.js';

const currency = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 });
export const rupees = (value) => `PKR ${currency.format(Number(value))}`;
export const speed = (kbps) => Math.round(kbps / 1024);
export const firstBill = (plan) => plan.firstInvoicePkr ?? (Number(plan.pricePkr) + Number(plan.installationFeePkr));
export const planTerm = (plan) => plan.durationMonths === 1 ? 'Monthly fee' : `Every ${plan.durationMonths} months`;
export const coverageCities = ['Islamabad', 'Rawalpindi', 'Karachi'];

export function connectionPath({ packageId, areaId, city, details = false } = {}) {
  const params = new URLSearchParams();
  if (areaId) params.set('area', areaId);
  if (city) params.set('city', city);
  const query = params.toString();
  return `/apply${packageId ? `/${packageId}` : ''}${details ? '/details' : ''}${query ? `?${query}` : ''}`;
}

export function useConnectionOptions() {
  return useQuery({
    queryKey: ['public-connection-options'],
    queryFn: async () => (await api.get('/public/connections/options')).data,
  });
}
