import { useQuery, useQueryClient } from '@tanstack/react-query';
import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { api } from './lib/api';
import { useAuth } from './store/auth';
import { useUi } from './store/ui';

type AreaNotice = {
  id: number;
  kind: string;
  title: string;
  message: string;
  startsAt: string;
  updatedAt: string;
  estimatedRestoreAt?: string;
  resolvedAt?: string;
};

const channel = 'wancom-area-notices';
const prefix = 'wancom-area-';
const native = Platform.OS === 'android' || Platform.OS === 'ios';
let permissionAsked = false;
let notificationQueue = Promise.resolve();

if (native) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
    }),
  });
}

export function useAreaNotices() {
  return useQuery({
    queryKey: ['area-notices'],
    refetchInterval: 15_000,
    queryFn: async () => (await api.get<{ covered: boolean; items: AreaNotice[] }>('/api/customer/me/area-service-status')).data,
  });
}

function queue(task: () => Promise<void>) {
  notificationQueue = notificationQueue.then(task).catch(() => {});
}

async function dismissObsolete(keep: Set<string>) {
  const visible = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(visible
    .map((notification) => notification.request.identifier)
    .filter((id) => id.startsWith(prefix) && !keep.has(id))
    .map((id) => Notifications.dismissNotificationAsync(id)));
}

async function showNewNotices(customerId: number, items: AreaNotice[], isCurrent: () => boolean) {
  if (!isCurrent()) return;
  const idFor = (notice: AreaNotice) => prefix + customerId + '-' + notice.id;
  await dismissObsolete(new Set(items.map(idFor)));
  if (!items.length || !isCurrent() || AppState.currentState !== 'active') return;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(channel, {
      name: 'Area service notices',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain && !permissionAsked && isCurrent()) {
    permissionAsked = true;
    permission = await Notifications.requestPermissionsAsync();
  }
  if (!permission.granted || !isCurrent()) return;

  const file = new File(Paths.document, prefix + customerId + '.json');
  let saved: string[] = [];
  try {
    const data: unknown = file.exists ? JSON.parse(file.textSync()) : [];
    if (Array.isArray(data)) saved = data.filter((id): id is string => typeof id === 'string');
  } catch { /* Recover from an unreadable local history. */ }
  const seen = new Set(saved);
  for (const notice of items) {
    const identifier = idFor(notice);
    if (seen.has(identifier) || !isCurrent()) continue;
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title: 'WANCOM · ' + notice.title, body: notice.message, sound: 'default' },
      trigger: Platform.OS === 'android' ? { channelId: channel } : null,
    });
    if (!isCurrent()) {
      await Notifications.dismissNotificationAsync(identifier);
      break;
    }
    seen.add(identifier);
    if (!file.exists) file.create();
    file.write(JSON.stringify([...seen].slice(-250)));
  }
}

export function AreaNoticeNotifications() {
  const customerId = useAuth((state) => state.customer?.id);
  const version = useAuth((state) => state.sessionVersion);
  const client = useQueryClient();
  const { data, dataUpdatedAt } = useAreaNotices();

  useEffect(() => {
    if (!native) return;
    const isCurrent = () => useAuth.getState().sessionVersion === version;
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void client.invalidateQueries({ queryKey: ['area-notices'] });
    });
    const response = Notifications.addNotificationResponseReceivedListener((event) => {
      if (!isCurrent() || !event.notification.request.identifier.startsWith(prefix + customerId + '-')) return;
      useUi.getState().setTab('home');
    });
    return () => {
      appState.remove();
      response.remove();
      queue(() => dismissObsolete(new Set()));
    };
  }, [client, customerId, version]);

  useEffect(() => {
    if (!native || !customerId || !data || !dataUpdatedAt) return;
    const current = () => useAuth.getState().sessionVersion === version;
    queue(() => showNewNotices(customerId, data.items.filter((item) => !item.resolvedAt), current));
  }, [customerId, data, dataUpdatedAt, version]);

  return null;
}
