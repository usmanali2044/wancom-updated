import { File, Paths } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { compareRoom, measureRoomDownload } from './lib/speed-download';
import { useAuth } from './store/auth';
import { useUi } from './store/ui';
import type { Theme } from './theme';
import { Btn, Card, Field, Screen } from './ui';

type Reading = {
  name: string;
  mbps: number;
  previousMbps?: number;
  referenceMbps?: number;
  measuredAt?: string;
  varied?: boolean;
};
type Survey = { baseline?: Reading; rooms: Reading[] };
const baselineName = 'Near router';

function readSurvey(file: File): Survey {
  try {
    if (file.exists) {
      const saved = JSON.parse(file.textSync()) as Survey;
      return { ...saved, rooms: saved.rooms.map((room) => ({
        ...room, referenceMbps: room.referenceMbps ?? saved.baseline?.mbps,
      })) };
    }
  } catch { /* Recover from an unreadable local survey. */ }
  return { rooms: [] };
}

export function WifiRoomCheckScreen({ t }: { t: Theme }) {
  const back = useUi((state) => state.back);
  const customerId = useAuth((state) => state.customer?.id);
  const [file] = useState(() => new File(Paths.document, 'wancom-room-check-' + customerId + '.json'));
  const [survey, setSurvey] = useState(() => readSurvey(file));
  const [name, setName] = useState('');
  const [running, setRunning] = useState('');
  const [samples, setSamples] = useState(0);
  const [error, setError] = useState('');
  const measurement = useRef<AbortController | null>(null);
  useEffect(() => () => {
    const controller = measurement.current;
    measurement.current = null;
    controller?.abort();
  }, []);

  function save(next: Survey) {
    try {
      if (!file.exists) file.create();
      file.write(JSON.stringify(next));
      setSurvey(next);
      setError('');
    } catch { setError('Could not save this change. Free some phone storage and try again.'); }
  }

  async function measure(room: string, baseline = false) {
    if (measurement.current) return;
    const controller = new AbortController();
    measurement.current = controller;
    setRunning(room);
    setSamples(0);
    setError('');
    const timeout = setTimeout(() => controller.abort(), 45_000);
    try {
      const stats = await measureRoomDownload(controller.signal, (count) => {
        if (!controller.signal.aborted) setSamples(count);
      });
      if (controller.signal.aborted) return;
      const existing = baseline ? survey.baseline : survey.rooms.find((item) => item.name === room);
      const reading: Reading = { ...stats, name: room, measuredAt: new Date().toISOString(),
        previousMbps: existing?.mbps, referenceMbps: baseline ? undefined : survey.baseline?.mbps };
      save(baseline ? { ...survey, baseline: reading } : {
        ...survey, rooms: existing ? survey.rooms.map((item) => item.name === room ? reading : item) : [...survey.rooms, reading],
      });
      if (!baseline) setName('');
    } catch {
      if (measurement.current === controller) setError('Test could not finish. Check your Wi-Fi and try again.');
    } finally {
      clearTimeout(timeout);
      if (measurement.current === controller) {
        measurement.current = null;
        setRunning('');
      }
    }
  }

  const baseline = survey.baseline;
  const roomName = name.trim();
  const duplicate = survey.rooms.some((room) => room.name.toLowerCase() === roomName.toLowerCase());
  const slowest = survey.rooms.reduce<Reading | undefined>((lowest, room) =>
    !lowest || room.mbps < lowest.mbps ? room : lowest, undefined);
  const scale = Math.max(1, baseline?.mbps ?? 0, ...survey.rooms.map((room) => room.mbps));
  const title = { color: t.text, fontWeight: '800' as const, fontSize: 18 };

  return <Screen t={t} title="Wi-Fi Room Check" onBack={back} form>
    <Card t={t} tone="mint">
      <Text accessibilityRole="header" style={title}>Check Wi-Fi room by room</Text>
      <Text style={{ color: t.muted, marginVertical: 8 }}>Use the same Wi-Fi for every check and pause large downloads. Start near the router, then move to another room. A check uses about 3 MB.</Text>
      {baseline ? <Text style={{ color: t.accent, fontSize: 24, fontWeight: '900' }}>{baseline.mbps} Mbps near router</Text> : null}
      <Btn t={t} label={baseline ? 'Retest near router' : 'Test near router'}
        loading={running === baselineName} disabled={!!running} onPress={() => { void measure(baselineName, true); }}/>
      {running ? <Text accessibilityLiveRegion="polite" style={{ color: t.muted, marginTop: 8 }}>Testing {running} · {samples}/3 samples</Text> : null}
    </Card>
    {error ? <Text accessibilityLiveRegion="polite" style={{ color: t.danger, marginBottom: 8 }}>{error}</Text> : null}
    {baseline ? <Card t={t}>
      <Text accessibilityRole="header" style={title}>Test another room</Text>
      <Field t={t} placeholder="Room name, e.g. Bedroom" value={name} onChange={setName} maxLength={35}/>
      {duplicate ? <Text style={{ color: t.warning }}>This room is saved. Use its Retest button below.</Text> : null}
      <Btn t={t} label="Test this room" loading={!!running && running === roomName && running !== baselineName}
        disabled={!!running || !roomName || duplicate || roomName.toLowerCase() === baselineName.toLowerCase() || survey.rooms.length >= 12}
        onPress={() => { void measure(roomName); }}/>
      {survey.rooms.length >= 12 ? <Text style={{ color: t.muted }}>12 rooms saved. Remove a room to add another.</Text> : null}
    </Card> : null}
    {slowest ? <Card t={t} tone="warm">
      <Text accessibilityRole="header" style={title}>Slowest tested room</Text>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: '700', marginTop: 5 }}>{slowest.name} · {slowest.mbps} Mbps</Text>
      <Text style={{ color: t.muted, marginTop: 5 }}>Try moving the router into a higher, open spot. Retest this room from the same position to see the change.</Text>
    </Card> : null}
    {baseline ? <Card t={t}>
      <Text accessibilityRole="header" style={title}>Room comparison</Text>
      {[baseline, ...survey.rooms].map((reading) => {
        const reference = reading === baseline;
        const difference = reference ? null : compareRoom(reading.mbps, reading.referenceMbps ?? 0);
        const delta = reading.previousMbps === undefined ? null : Math.round((reading.mbps - reading.previousMbps) * 10) / 10;
        const color = difference !== null && difference < -35 ? t.warning : t.accent;
        return <View key={reading.name} style={{ gap: 6, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: t.border }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
            <Text style={{ color: t.text, fontWeight: '800', flexShrink: 1 }}>{reading.name}</Text>
            <Text style={{ color, fontSize: 17, fontWeight: '900' }}>{reading.mbps} Mbps</Text>
          </View>
          <View style={{ height: 9, borderRadius: 5, backgroundColor: t.border }}>
            <View style={{ width: `${Math.round(reading.mbps / scale * 100)}%`, height: 9, borderRadius: 5, backgroundColor: color }}/>
          </View>
          {difference === null ? null : <Text style={{ color: t.muted }}>{difference === 0 ? 'Same as near router' :
            Math.abs(difference) + (difference < 0 ? '% slower' : '% faster') + ' than the ' + reading.referenceMbps + ' Mbps router reading'}</Text>}
          {reading.varied ? <Text style={{ color: t.warning }}>Samples varied. Try again when the network is quiet.</Text> : null}
          {delta === null ? null : <Text style={{ color: t.text, fontWeight: '700' }}>
            Before {reading.previousMbps} → after {reading.mbps} Mbps ({delta > 0 ? '+' : ''}{delta.toFixed(1)} Mbps)
          </Text>}
          {reading.measuredAt ? <Text style={{ color: t.muted, fontSize: 12 }}>{new Date(reading.measuredAt).toLocaleString()}</Text> : null}
          {reference ? null : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Btn t={t} kind="ghost" label={'Retest ' + reading.name} disabled={!!running} loading={running === reading.name}
              onPress={() => { void measure(reading.name); }}/>
            <Btn t={t} kind="ghost" label="Remove room" disabled={!!running} onPress={() => {
              Alert.alert('Remove ' + reading.name + '?', 'This removes the room and its saved readings from this phone.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Remove', style: 'destructive', onPress: () => save({ ...survey, rooms: survey.rooms.filter((room) => room !== reading) }) },
              ]);
            }}/>
          </View>}
        </View>;
      })}
      <Text style={{ color: t.muted, marginTop: 10 }}>Each result uses the middle of three download samples. Speed depends on your Wi-Fi and internet traffic at the time of the check.</Text>
    </Card> : null}
  </Screen>;
}
