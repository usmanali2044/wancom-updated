import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactElement } from 'react';
import { ActivityIndicator, Image, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, StatusBar as NativeStatusBar, StyleSheet, Text, View } from 'react-native';
import { ConnectionShiftScreen } from './src/FieldServiceScreens';
import { AreaNoticeNotifications } from './src/area-notifications';
import { WifiRoomCheckScreen } from './src/WifiRoomCheckScreen';
import { SupportScreen } from './src/SupportScreen';
import { api } from './src/lib/api';
import { parseCheckoutReturn, refreshBilling } from './src/lib/billing';
import {
  ActivityScreen,
  AddonsScreen,
  BillScreen,
  FeedbackScreen,
  DevicesScreen,
  HomeScreen,
  MoreScreen,
  NasScreen,
  PackageScreen,
  PasswordScreen,
  ProfileScreen,
  SpeedScreen,
} from './src/screens';
import { useAuth } from './src/store/auth';
import { TabName, useUi, type CheckoutReturn } from './src/store/ui';
import { Theme, dark, light } from './src/theme';
import { BrandMark, Btn, Field, FormScrollView } from './src/ui';

const queryClient = new QueryClient();
const connectionApplicationUrl = process.env.EXPO_PUBLIC_CONNECTIONS_URL ??
  (__DEV__ ? 'http://localhost:35373/apply' : undefined);
useAuth.subscribe((state, previous) => {
  if (state.sessionVersion !== previous.sessionVersion) {
    queryClient.clear();
    useUi.setState({ checkoutReturn: null, billingRefreshUntil: 0, tab: 'home', screen: null });
  }
});

type AuthView = 'login' | 'forgot-password' | 'reset-password' | 'forgot-username';

function Splash({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, 1800);
    return () => clearTimeout(id);
  }, [onDone]);
  return (
    <View style={[authStyles.splash, { backgroundColor: light.brandDark }]}>
      <StatusBar style="light" />
      <BrandMark size={72} />
      <Text style={[authStyles.wordmark, { color: light.brandText }]}>WANCOM</Text>
      <ActivityIndicator color={light.brandMint} />
    </View>
  );
}

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const t = useUi((s) => s.dark) ? dark : light;
  const toggleTheme = useUi((s) => s.toggleTheme);
  return (
    <View style={[authStyles.shell, { backgroundColor: t.bg }]}>
      <StatusBar style={t.mode === 'dark' ? 'light' : 'dark'} />
      <FormScrollView contentContainerStyle={authStyles.scroll}>
        <View style={authStyles.page}>
          <View style={authStyles.brandRow}>
            <BrandMark size={40} />
            <Text style={[authStyles.wordmark, { color: t.text }]}>WANCOM</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Use ${t.mode === 'dark' ? 'light' : 'dark'} theme`}
              onPress={toggleTheme} style={[authStyles.themeButton, { backgroundColor: t.card, borderColor: t.border }]}>
              <Text style={{ color: t.accent, fontWeight: '700' }}>{t.mode === 'dark' ? 'Light' : 'Dark'}</Text>
            </Pressable>
          </View>
          <View style={[authStyles.panel, { backgroundColor: t.card, borderColor: t.border }]}>
            <View style={[authStyles.portalLabel, { backgroundColor: t.soft }]}>
              <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>Customer portal</Text>
            </View>
            <Text accessibilityRole="header" style={[authStyles.heading, { color: t.text }]}>{title}</Text>
            <Text style={[authStyles.subtitle, { color: t.muted }]}>{subtitle}</Text>
            {children}
          </View>
        </View>
      </FormScrollView>
    </View>
  );
}

const authStyles = StyleSheet.create({
  splash: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 },
  shell: { flex: 1, paddingTop: Platform.OS === 'android' ? NativeStatusBar.currentHeight : 0 },
  scroll: { flexGrow: 1, justifyContent: 'center', paddingTop: Platform.OS === 'android' ? 24 : 54, paddingBottom: 40, paddingHorizontal: 20 },
  page: { alignSelf: 'center', width: '100%', maxWidth: 440, gap: 20 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wordmark: { flexShrink: 1, fontSize: 18, fontWeight: '900', letterSpacing: 1.5 },
  themeButton: { marginLeft: 'auto', borderWidth: 1, borderRadius: 2, paddingHorizontal: 13, minHeight: 44, justifyContent: 'center' },
  portalLabel: { alignSelf: 'center', borderRadius: 2, paddingVertical: 6, paddingHorizontal: 12, marginBottom: 10 },
  panel: { borderRadius: 2, borderWidth: 1, padding: 20 },
  heading: { fontSize: 29, lineHeight: 35, letterSpacing: -.9, fontWeight: '900', textAlign: 'center' },
  subtitle: { fontSize: 14, lineHeight: 20, marginTop: 6, marginBottom: 13, textAlign: 'center' },
});

function Login() {
  const t = useUi((s) => s.dark) ? dark : light;
  const setSession = useAuth((s) => s.setSession);
  const [view, setView] = useState<AuthView>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  const clear = () => {
    setError('');
    setInfo('');
  };

  const onLogin = async () => {
    Keyboard.dismiss();
    clear();
    setLoading(true);
    try {
      const { data } = await api.post('/auth/login', { username, password });
      setSession(data.accessToken, data.refreshToken, data.customer);
    } catch (e: any) {
      const msg = e?.response?.data?.message;
      setError(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const onForgotPassword = async () => {
    Keyboard.dismiss();
    clear();
    setLoading(true);
    try {
      const { data } = await api.post('/auth/forgot-password', { username });
      setInfo(data.message + (data.emailHint ? ` (${data.emailHint})` : ''));
      setView('reset-password');
    } catch (e: any) {
      setError(e?.response?.data?.message ?? 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const onReset = async () => {
    Keyboard.dismiss();
    clear();
    setLoading(true);
    try {
      const { data } = await api.post('/auth/reset-password', { username, code, newPassword });
      setInfo(data.message);
      setPassword(newPassword);
      setView('login');
    } catch (e: any) {
      setError(e?.response?.data?.message ?? 'Reset failed');
    } finally {
      setLoading(false);
    }
  };

  const onForgotUsername = async () => {
    Keyboard.dismiss();
    clear();
    setLoading(true);
    try {
      const { data } = await api.post('/auth/forgot-username', { email });
      setInfo(data.message);
    } catch (e: any) {
      setError(e?.response?.data?.message ?? 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  if (view === 'forgot-password') {
    return (
      <AuthShell title="Forgot password" subtitle="Enter your username. We will email a reset code.">
        <Field t={t} value={username} onChange={setUsername} placeholder="Username" autoComplete="username" />
        {error ? <Text style={{ color: t.danger, marginTop: 8 }}>{error}</Text> : null}
        {info ? <Text style={{ color: t.ok, marginTop: 8 }}>{info}</Text> : null}
        <View style={{ marginTop: 16 }}>
          <Btn t={t} label="Send code to email" loading={loading} onPress={onForgotPassword} />
        </View>
        <Pressable onPress={() => setView('login')} style={{ marginTop: 16 }}>
          <Text style={{ color: t.accent, fontWeight: '700', textAlign: 'center' }}>Back to login</Text>
        </Pressable>
      </AuthShell>
    );
  }

  if (view === 'reset-password') {
    return (
      <AuthShell title="Enter reset code" subtitle="Check your email for the 6-digit code.">
        <Field t={t} value={username} onChange={setUsername} placeholder="Username" autoComplete="username" />
        <Field t={t} value={code} onChange={setCode} placeholder="6-digit code" inputMode="numeric" maxLength={6} autoComplete="one-time-code" />
        <Field t={t} value={newPassword} onChange={setNewPassword} placeholder="New password" secure autoComplete="new-password" />
        {error ? <Text style={{ color: t.danger, marginTop: 8 }}>{error}</Text> : null}
        {info ? <Text style={{ color: t.ok, marginTop: 8 }}>{info}</Text> : null}
        <View style={{ marginTop: 16 }}>
          <Btn t={t} label="Update password" loading={loading} onPress={onReset} />
        </View>
        <Pressable onPress={() => setView('login')} style={{ marginTop: 16 }}>
          <Text style={{ color: t.accent, fontWeight: '700', textAlign: 'center' }}>Back to login</Text>
        </Pressable>
      </AuthShell>
    );
  }

  if (view === 'forgot-username') {
    return (
      <AuthShell title="Forgot username" subtitle="Enter your registered email. We will send your username.">
        <Field t={t} value={email} onChange={setEmail} placeholder="Email" inputMode="email" autoComplete="email" />
        {error ? <Text style={{ color: t.danger, marginTop: 8 }}>{error}</Text> : null}
        {info ? <Text style={{ color: t.ok, marginTop: 8 }}>{info}</Text> : null}
        <View style={{ marginTop: 16 }}>
          <Btn t={t} label="Send username" loading={loading} onPress={onForgotUsername} />
        </View>
        <Pressable onPress={() => setView('login')} style={{ marginTop: 16 }}>
          <Text style={{ color: t.accent, fontWeight: '700', textAlign: 'center' }}>Back to login</Text>
        </Pressable>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Sign in to WANCOM" subtitle="Use the username provided with your connection.">
      <Field t={t} value={username} onChange={setUsername} placeholder="Username" autoComplete="username" />
      <Field t={t} value={password} onChange={setPassword} placeholder="Password" secure autoComplete="current-password"
        returnKeyType="go" onSubmitEditing={() => { if (!loading && username && password) void onLogin(); }} />
      {error ? <Text style={{ color: t.danger, marginTop: 8 }}>{error}</Text> : null}
      {info ? <Text style={{ color: t.ok, marginTop: 8 }}>{info}</Text> : null}
      <View style={{ marginTop: 16 }}>
        <Btn t={t} label="Sign in" loading={loading} onPress={onLogin} />
      </View>
      <Pressable accessibilityRole="button" onPress={() => { clear(); setView('forgot-password'); }} style={{ marginTop: 8, minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: t.accent, fontWeight: '700', textAlign: 'center' }}>Forgot password?</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => { clear(); setView('forgot-username'); }} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: t.muted, fontWeight: '700', textAlign: 'center' }}>Forgot username?</Text>
      </Pressable>
      {connectionApplicationUrl ? <Pressable accessibilityRole="link"
        onPress={() => Linking.openURL(connectionApplicationUrl).catch(() => setError('Could not open the WANCOM application page.'))}
        style={{ marginTop: 10, minHeight: 44, justifyContent: 'center', borderRadius: 2, backgroundColor: t.soft, paddingHorizontal: 10, paddingVertical: 8 }}>
        <Text style={{ color: t.accent, fontWeight: '800', textAlign: 'center' }}>Apply for a new connection</Text>
      </Pressable> : null}
    </AuthShell>
  );
}

function Tabs({ t }: { t: Theme }) {
  const tab = useUi((s) => s.tab);
  const setTab = useUi((s) => s.setTab);
  const items = [
    { key: 'home', label: 'Home', icon: require('./assets/navigation/home.png') },
    { key: 'speed', label: 'Speed', icon: require('./assets/navigation/speed.png') },
    { key: 'addons', label: 'Add-ons', icon: require('./assets/navigation/addons.png') },
    { key: 'complaints', label: 'Support', icon: require('./assets/navigation/feedback.png') },
    { key: 'more', label: 'More', icon: require('./assets/navigation/more.png') },
  ] as const;
  // Samsung / Android system nav (3 buttons) covers tabs — lift above it
  const bottomPad = Platform.OS === 'android' ? 48 : 22;
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: t.card,
        borderTopColor: t.border,
        borderTopWidth: 1,
        paddingBottom: bottomPad,
        paddingTop: 6,
        paddingHorizontal: 5,
      }}
    >
      {items.map((x) => {
        const on = tab === x.key;
        return (
          <Pressable
            key={x.key}
            onPress={() => setTab(x.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: 3, paddingHorizontal: 2, paddingVertical: 3, minHeight: 56,
              justifyContent: 'center', borderRadius: 2, opacity: pressed ? .7 : 1 })}
          >
            <View style={{ minWidth: 42, height: 28, borderRadius: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.soft : 'transparent' }}>
              <Image accessible={false} source={x.icon} style={{ width: 20, height: 20, tintColor: on ? t.accent : t.muted }}/>
            </View>
            <Text
              style={{ fontSize: 11, fontWeight: '800', color: on ? t.accent : t.muted, textAlign: 'center' }}
            >
              {x.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Shell() {
  const t = useUi((s) => s.dark) ? dark : light;
  const tab = useUi((s) => s.tab);
  const screen = useUi((s) => s.screen);
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const stack: Record<string, ReactElement> = {
    package: <PackageScreen t={t} />,
    nas: <NasScreen t={t} />,
    password: <PasswordScreen t={t} />,
    devices: <DevicesScreen t={t} />,
    bill: <BillScreen t={t} />,
    shift: <ConnectionShiftScreen t={t} />,
    wifiRooms: <WifiRoomCheckScreen t={t} />,
    profile: <ProfileScreen t={t} />,
    activity: <ActivityScreen t={t} />,
    feedback: <FeedbackScreen t={t} />,
  };
  const tabs: Record<TabName, ReactElement> = {
    home: <HomeScreen t={t} />,
    speed: <SpeedScreen t={t} asTab />,
    addons: <AddonsScreen t={t} asTab />,
    complaints: <SupportScreen t={t} />,
    more: <MoreScreen t={t} />,
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <AreaNoticeNotifications/>
      <View style={{ flex: 1 }}>{screen ? stack[screen] : tabs[tab]}</View>
      {screen || keyboardVisible ? null : <Tabs t={t} />}
      <StatusBar style={t.mode === 'dark' ? 'light' : 'dark'} />
    </View>
  );
}

function Root() {
  const [boot, setBoot] = useState(true);
  const token = useAuth((s) => s.token);

  useEffect(() => {
    let mounted = true;
    let returnPending: CheckoutReturn | null = null;
    const openBill = () => {
      if (!mounted || !returnPending || !useAuth.getState().token) return;
      const previous = useUi.getState().checkoutReturn;
      useUi.setState({
        checkoutReturn: returnPending.invoiceId ? returnPending : previous ?? returnPending,
      });
      returnPending = null;
      useUi.getState().go('bill');
      void refreshBilling(queryClient);
    };
    const handleReturn = (url: string | null) => {
      const checkoutReturn = parseCheckoutReturn(url);
      if (!checkoutReturn) return;
      returnPending = checkoutReturn;
      openBill();
    };
    const subscription = Linking.addEventListener('url', ({ url }) => handleReturn(url));
    const unsubscribeAuth = useAuth.subscribe(openBill);
    void Linking.getInitialURL().then(handleReturn).catch(() => {});
    return () => {
      mounted = false;
      subscription.remove();
      unsubscribeAuth();
    };
  }, []);

  if (boot) return <Splash onDone={() => setBoot(false)} />;
  return token ? <Shell /> : <Login />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Root />
      </KeyboardAvoidingView>
    </QueryClientProvider>
  );
}
