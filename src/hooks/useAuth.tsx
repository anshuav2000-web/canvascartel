import { useState, useEffect, createContext, useContext, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isAdmin: boolean;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  // Real server-side role verification: isAdmin is true only if user_roles
  // contains an 'admin' row for this user (RLS lets users read their own rows).
  // Fail-closed: any error/empty result means NOT admin.
  const checkAdminRole = async (userId: string): Promise<boolean> => {
    try {
      // Bounded wait: a stalled backend/network must never trap the app in
      // an endless auth-loading state. Timeout = fail-closed (not admin).
      const query = supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', userId)
        .eq('role', 'admin');
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('admin-check-timeout')), 8000)
      );
      const { data, error } = await Promise.race([query, timeout]);
      if (error) throw error;
      const admin = !!data && data.length > 0;
      setIsAdmin(admin);
      return admin;
    } catch {
      setIsAdmin(false);
      return false;
    }
  };

  useEffect(() => {
    let cancelled = false;
    let deferTimer: ReturnType<typeof setTimeout> | null = null;

    const resolveSession = async (sess: Session | null) => {
      setSession(sess);
      setUser(sess?.user ?? null);
      try {
        if (sess?.user) {
          await checkAdminRole(sess.user.id);
        } else {
          setIsAdmin(false);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    // Never await Supabase calls inside onAuthStateChange: awaiting there can
    // deadlock supabase-js's auth lock (token refresh/getSession then hang
    // forever, leaving `loading` stuck true). Defer resolution out of the
    // callback instead.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, sess) => {
        if (deferTimer) clearTimeout(deferTimer);
        deferTimer = setTimeout(() => { void resolveSession(sess); }, 0);
      }
    );

    // INITIAL_SESSION also fires on subscribe; getSession covers any missed edge.
    supabase.auth.getSession()
      .then(({ data: { session: sess } }) => {
        if (!cancelled) void resolveSession(sess);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (deferTimer) clearTimeout(deferTimer);
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error as Error | null };
  };

  const signUp = async (email: string, password: string, fullName: string) => {
    const redirectUrl = `${window.location.origin}/`;

    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectUrl,
        data: {
          full_name: fullName
        }
      }
    });
    return { error: error as Error | null };
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setIsAdmin(false);
    setUser(null);
    setSession(null);
  };

  return (
    <AuthContext.Provider value={{ user, session, isAdmin, loading, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
