import { create } from 'zustand';

export type PackageInfo = {
  id: number;
  name: string;
  downloadKbps: number;
  uploadKbps?: number;
  pricePkr: string | number;
  netPricePkr?: number;
  discount?: { type: 'percentage' | 'fixed'; value: number; amountPkr: number } | null;
  installationFeePkr?: string | number;
  durationMonths?: number;
};

export type Customer = {
  id: number;
  username: string;
  fullName: string;
  cnic?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  status: 'active' | 'suspended' | 'expired' | string;
  expiresAt?: string | null;
  isOnline?: boolean;
  framedIp?: string | null;
  nasIp?: string | null;
  package?: PackageInfo | null;
  activeDiscount?: { id: number; name: string; type: 'percentage' | 'fixed'; value: string | number } | null;
};

type AuthState = {
  token: string | null;
  refreshToken: string | null;
  sessionVersion: number;
  customer: Customer | null;
  setSession: (token: string, refreshToken: string, customer: Customer) => void;
  rotateSession: (token: string, refreshToken: string, customer: Customer) => void;
  setCustomer: (customer: Customer) => void;
  logout: () => void;
};

export const useAuth = create<AuthState>((set) => ({
  token: null,
  customer: null,
  refreshToken: null,
  sessionVersion: 0,
  setSession: (token, refreshToken, customer) => set((state) => ({
    token, refreshToken, customer, sessionVersion: state.sessionVersion + 1,
  })),
  rotateSession: (token, refreshToken, customer) => set({ token, refreshToken, customer }),
  setCustomer: (customer) => set({ customer }),
  logout: () => set((state) => ({
    token: null, refreshToken: null, customer: null, sessionVersion: state.sessionVersion + 1,
  })),
}));
