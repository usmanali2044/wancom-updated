import { create } from 'zustand';

/** Bottom tabs — each is its own full section */
export type TabName = 'home' | 'speed' | 'addons' | 'complaints' | 'more';

/** Overlay screens opened from Home / More (with Back) */
export type ScreenName =
  | 'package'
  | 'nas'
  | 'password'
  | 'devices'
  | 'bill'
  | 'shift'
  | 'wifiRooms'
  | 'profile'
  | 'activity'
  | 'feedback';

type UiState = {
  dark: boolean;
  tab: TabName;
  screen: ScreenName | null;
  billingRefreshUntil: number;
  checkoutReturn: CheckoutReturn | null;
  toggleTheme: () => void;
  setTab: (tab: TabName) => void;
  go: (screen: ScreenName) => void;
  back: () => void;
};

export type CheckoutReturn = {
  invoiceId: number | null;
  outcome: 'success' | 'cancelled' | 'unknown';
};

export const useUi = create<UiState>((set) => ({
  dark: false,
  tab: 'home',
  screen: null,
  billingRefreshUntil: 0,
  checkoutReturn: null,
  toggleTheme: () => set((s) => ({ dark: !s.dark })),
  setTab: (tab) => set({ tab, screen: null }),
  go: (screen) => set({ screen }),
  back: () => set({ screen: null }),
}));
