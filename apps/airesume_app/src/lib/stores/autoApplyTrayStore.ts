import { create } from 'zustand';

interface AutoApplyTrayState {
  isActive: boolean;
  activeCount: number;
  setTrayState: (isActive: boolean, activeCount: number) => void;
}

export const useAutoApplyTrayStore = create<AutoApplyTrayState>((set) => ({
  isActive: false,
  activeCount: 0,
  setTrayState: (isActive, activeCount) => set({ isActive, activeCount }),
}));
