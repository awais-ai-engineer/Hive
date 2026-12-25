'use client';

import { configureSounds, resetAudio, suppressSounds, type SoundPreferences } from './sounds';
import { apiData } from './spaces';
import { socket } from './socket';
import { createContext, useContext, useEffect, useState, useRef } from 'react';
import type { LoginInput, SignupInput } from '@hive/shared';
import { unsubscribeThisDevice } from './push';
import {
  apiFetch, endSession, refreshSession, responseData, setSession, subscribeSession, updateSessionUser,
  type AuthSession, type User,
} from './api';

export type FocusSession = { id: string; ends_at: string; allow_mentions: boolean };
export const FOCUS_CHANGED = 'hive:focus-changed';
type AuthContextValue = {
  focus: FocusSession | null;
  refreshFocus: (focus: FocusSession | null) => void;
  user: User | null;
  accessToken: string | null;
  loading: boolean;
  signup: (input: SignupInput) => Promise<void>;
  login: (input: LoginInput) => Promise<void>;
  logout: () => Promise<void>;
  updateUser: (user: User) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, updateSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [focus, setFocus] = useState<FocusSession | null>(null);
  const availabilityVersion = useRef(0);
  function refreshFocus(next: FocusSession | null) {
    availabilityVersion.current++;
    setFocus(next);
    if (next) suppressSounds(true);
    try { localStorage.setItem(FOCUS_CHANGED, String(Date.now())); } catch {}
    window.dispatchEvent(new Event(FOCUS_CHANGED));
  }

  useEffect(() => {
    const unsubscribe = subscribeSession(updateSession);
    let active = true;
    refreshSession().finally(() => { if (active) setLoading(false); });
    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!session?.user.id) { resetAudio(); setFocus(null); return; }
    setFocus(null);
    let active = true;
    const refreshAvailability = async () => {
      const version = ++availabilityVersion.current;
      try {
        const state = await apiData<{ sounds: SoundPreferences; suppress: boolean; focus?: FocusSession | null }>('/api/me/communication-state');
        if (active && version === availabilityVersion.current) {
          configureSounds(state.sounds); suppressSounds(state.suppress);
          const next = state.focus && Date.parse(state.focus.ends_at) > Date.now() ? state.focus : null;
          setFocus(next);
        }
      } catch { /* keep the current suppression choice on transient errors */ }
    };
    void refreshAvailability();
    const timer = setInterval(() => void refreshAvailability(), 15000);
    socket.on('sounds:updated', configureSounds);
    socket.on('availability:changed', refreshAvailability).on('connect', refreshAvailability);
    const crossTab = (event: StorageEvent) => { if (event.key === FOCUS_CHANGED) void refreshAvailability(); };
    window.addEventListener('storage', crossTab);
    window.addEventListener(FOCUS_CHANGED, refreshAvailability);
    window.addEventListener('focus', refreshAvailability);
    return () => { active = false; clearInterval(timer); window.removeEventListener('storage', crossTab); window.removeEventListener('focus', refreshAvailability); window.removeEventListener(FOCUS_CHANGED, refreshAvailability); resetAudio(); socket.off('sounds:updated', configureSounds); socket.off('availability:changed', refreshAvailability).off('connect', refreshAvailability); };
  }, [session?.user.id]);

  useEffect(() => {
    if (!focus) return;
    const endsAt = Date.parse(focus.ends_at);
    const timer = setTimeout(() => {
      setFocus(current => current?.id === focus.id ? null : current);
      window.dispatchEvent(new Event(FOCUS_CHANGED));
    }, Math.max(0, endsAt - Date.now() + 100));
    return () => clearTimeout(timer);
  }, [focus?.id, focus?.ends_at]);

  async function authenticate(endpoint: string, input: LoginInput | SignupInput) {
    const response = await apiFetch(`/api/auth/${endpoint}`, {
      method: 'POST', body: JSON.stringify(input),
    });
    setSession(await responseData<AuthSession>(response));
  }

  return (
    <AuthContext.Provider value={{
      user: session?.user ?? null,
      focus, refreshFocus,
      accessToken: session?.access_token ?? null,
      loading,
      signup: input => authenticate('signup', input),
      login: input => authenticate('login', input),
      logout: async () => { await unsubscribeThisDevice().catch(() => {}); await endSession(); },
      updateUser: updateSessionUser,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider is required');
  return context;
}
