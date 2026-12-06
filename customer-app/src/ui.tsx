import { useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewProps,
  type TextInputProps,
} from 'react-native';
import { Theme } from './theme';

export function BrandMark({ size = 44 }: { size?: number }) {
  return <View style={[styles.mark, { width: size, height: size }]}>
    <Image source={require('../assets/wancom-mark.png')} resizeMode="contain"
      style={{ width: size * .74, height: size * .64 }} />
  </View>;
}

export function FormScrollView({ children, ...props }: Pick<ScrollViewProps, 'children' | 'style' | 'contentContainerStyle'>) {
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);

  return <ScrollView
    {...props}
    ref={scroll}
    keyboardShouldPersistTaps="handled"
    scrollEventThrottle={16}
    onScroll={({ nativeEvent }) => { offset.current = nativeEvent.contentOffset.y; }}
    onLayout={() => {
      const input = TextInput.State.currentlyFocusedInput();
      const viewport = scroll.current?.getNativeScrollRef();
      if (!input || !viewport || !Keyboard.isVisible()) return;
      viewport.measureInWindow((_x, viewportTop, _width, viewportHeight) => {
        input.measureInWindow((_left, top, _inputWidth, inputHeight) => {
          // Keep room for the action below the focused field.
          const clipped = top + inputHeight + 72 - viewportTop - viewportHeight;
          if (clipped > 0) scroll.current?.scrollTo({ y: offset.current + clipped, animated: true });
        });
      });
    }}
  >{children}</ScrollView>;
}

export function Screen({
  t,
  children,
  title,
  onBack,
  form,
}: {
  t: Theme;
  children: ReactNode;
  title?: string;
  onBack?: () => void;
  form?: boolean;
}) {
  const Body = form ? FormScrollView : ScrollView;
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {title ? (
        <View
          style={[
            styles.header,
            { backgroundColor: t.bg, borderBottomColor: t.border },
          ]}
        >
          {onBack ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={onBack}
              style={({ pressed }) => [styles.back, { backgroundColor: t.soft, opacity: pressed ? .75 : 1 }]}>
              <Text style={{ color: t.accent, fontSize: 27, lineHeight: 35 }}>{'‹'}</Text>
            </Pressable>
          ) : (
            <View style={{ width: 44 }} />
          )}
          <Text accessibilityRole="header" style={[styles.headerTitle, { color: t.text }]}>{title}</Text>
          <View style={{ width: 44 }} />
        </View>
      ) : null}
      <Body contentContainerStyle={{ padding: 16, paddingBottom: 28 }}>{children}</Body>
    </View>
  );
}

export function Card({ t, children, pad = 16, tone = 'default' }: { t: Theme; children: ReactNode; pad?: number; tone?: 'default' | 'mint' | 'warm' }) {
  const backgroundColor = tone === 'mint' ? t.soft : tone === 'warm' ? t.warm : t.card;
  return (
    <View style={[styles.card, { backgroundColor, borderColor: t.border, padding: pad }]}>
      {children}
    </View>
  );
}

export function Btn({
  t,
  label,
  onPress,
  loading,
  disabled,
  kind = 'primary',
}: {
  t: Theme;
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  kind?: 'primary' | 'ghost' | 'light' | 'danger';
}) {
  const bg = { danger: t.danger, ghost: 'transparent', light: '#ffffff25', primary: t.action }[kind];
  const color = { danger: t.onDanger, ghost: t.accent, light: t.brandText, primary: t.onAction }[kind];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(loading || disabled), busy: Boolean(loading) }}
      disabled={loading || disabled}
      style={({ pressed }) => [
        styles.btn,
        { backgroundColor: bg, borderColor: kind === 'ghost' ? t.border : 'rgba(255,255,255,0.35)', borderWidth: kind === 'ghost' || kind === 'light' ? 1 : 0 },
        { opacity: disabled ? .55 : pressed ? .84 : 1 },
      ]}
    >
      {loading ? <ActivityIndicator color={color} /> : <Text style={{ color, fontWeight: '800' }}>{label}</Text>}
    </Pressable>
  );
}

export function Field({
  t,
  onChange,
  placeholder,
  secure,
  multiline,
  ...props
}: Pick<TextInputProps, 'value' | 'autoComplete' | 'inputMode' | 'maxLength' | 'returnKeyType' | 'onSubmitEditing'> & {
  t: Theme;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  secure?: boolean;
  multiline?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [showValue, setShowValue] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: t.text }]}>{placeholder}</Text>
      <View style={[styles.fieldFrame, { borderColor: focused ? t.accent : t.border, backgroundColor: t.bg }]}>
        <TextInput
          {...props}
          accessibilityLabel={placeholder}
          onChangeText={onChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={multiline ? 'Type here…' : undefined}
          placeholderTextColor={t.muted}
          secureTextEntry={secure && !showValue}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          autoCapitalize={multiline ? 'sentences' : 'none'}
          autoCorrect={Boolean(multiline)}
          style={[styles.input, { color: t.text }, multiline && styles.multiline]}
        />
        {secure ? <Pressable accessibilityRole="button"
          accessibilityLabel={`${showValue ? 'Hide' : 'Show'} ${placeholder.toLowerCase()}`}
          onPress={() => setShowValue(!showValue)} style={styles.fieldAction}>
          <Text style={{ color: t.accent, fontWeight: '700' }}>{showValue ? 'Hide' : 'Show'}</Text>
        </Pressable> : null}
      </View>
    </View>
  );
}

export function TransferIcon({ direction, color }: { direction: 'download' | 'upload'; color: string }) {
  const uploading = direction === 'upload';
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.transferIcon}>
      <View style={[styles.transferShaft, { backgroundColor: color, top: uploading ? 5 : 3 }]} />
      <View style={[styles.transferHead, { borderColor: color, top: uploading ? 4 : 8, transform: [{ rotate: uploading ? '225deg' : '45deg' }] }]} />
      <View style={[styles.transferTray, { borderColor: color }]} />
    </View>
  );
}

export function TransferStat({
  t,
  direction,
  value,
  unit,
}: {
  t: Theme;
  direction: 'download' | 'upload';
  value: string;
  unit?: string;
}) {
  return (
    <View style={[styles.stat, { backgroundColor: t.card, borderColor: t.border }]}>
      <TransferIcon direction={direction} color={t.accent} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.muted, fontWeight: '700' }}>{direction === 'download' ? 'Download' : 'Upload'}</Text>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '900' }}>
          {value} {unit}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { borderRadius: 2, backgroundColor: '#f5f8ee', alignItems: 'center', justifyContent: 'center' },
  header: {
    paddingTop: 52,
    paddingBottom: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { flex: 1, fontSize: 22, fontWeight: '600', letterSpacing: -.4, textAlign: 'center' },
  back: { alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44, borderRadius: 2 },
  card: { borderRadius: 2, borderWidth: 1, marginBottom: 12, gap: 8 },
  btn: { borderRadius: 2, minHeight: 48, paddingVertical: 12, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  field: { marginTop: 13, gap: 6 },
  fieldLabel: { fontSize: 13, fontWeight: '700' },
  fieldFrame: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 2 },
  input: { flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 11, paddingHorizontal: 12, fontSize: 16 },
  multiline: { minHeight: 108 },
  fieldAction: { justifyContent: 'center', minHeight: 44, minWidth: 44, paddingHorizontal: 10 },
  stat: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 2,
    borderWidth: 1,
    padding: 12,
  },
  transferIcon: { width: 22, height: 22 },
  transferShaft: { position: 'absolute', left: 10, width: 2, height: 11, borderRadius: 1 },
  transferHead: { position: 'absolute', left: 7, width: 8, height: 8, borderRightWidth: 2, borderBottomWidth: 2 },
  transferTray: { position: 'absolute', top: 14, left: 3, width: 16, height: 6, borderWidth: 2, borderTopWidth: 0, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
});
