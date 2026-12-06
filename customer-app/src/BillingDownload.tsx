import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { useState } from 'react';
import { Platform, Text } from 'react-native';
import { api } from './lib/api';
import { useAuth } from './store/auth';
import type { Theme } from './theme';
import { Btn } from './ui';

export function BillingDownload({ t, path, label }: { t: Theme; path: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function save() {
    const version = useAuth.getState().sessionVersion;
    setBusy(true);
    setMessage('');
    let temp: File | undefined;
    try {
      const { data } = await api.get<{ filename: string; base64: string }>('/api/customer/me/' + path);
      if (version !== useAuth.getState().sessionVersion) return;
      if (!/^WANCOM-[a-z0-9-]+\.pdf$/i.test(data.filename)) throw new Error('Invalid document name');
      if (Platform.OS === 'android') {
        const folder = await Directory.pickDirectoryAsync();
        if (version !== useAuth.getState().sessionVersion) return;
        const file = folder.createFile(data.filename, 'application/pdf');
        try { file.write(data.base64, { encoding: 'base64' }); }
        catch (error) { if (file.exists) file.delete(); throw error; }
        setMessage('Saved. Open it from your selected folder anytime.');
      } else if (await isAvailableAsync()) {
        if (version !== useAuth.getState().sessionVersion) return;
        temp = new File(Paths.cache, data.filename);
        temp.create({ overwrite: true });
        temp.write(data.base64, { encoding: 'base64' });
        await shareAsync(temp.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Save PDF to Files' });
      } else {
        setMessage('Saving or sharing files is unavailable on this device.');
      }
    } catch (error) {
      const failure = error as { response?: { data?: { message?: string } }; message?: string };
      if (!/cancel/i.test(failure.message || '')) setMessage(failure.response?.data?.message || 'Could not save the PDF. Try again.');
    } finally {
      try { if (temp?.exists) temp.delete(); } catch { /* The system can clear cached files. */ }
      setBusy(false);
    }
  }
  return <>
    <Btn t={t} kind="ghost" label={label} loading={busy} disabled={busy} onPress={() => { void save(); }}/>
    {message ? <Text accessibilityLiveRegion="polite" style={{ color: t.muted }}>{message}</Text> : null}
  </>;
}
