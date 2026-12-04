import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, RefreshControl, SafeAreaView, ScrollView, StyleSheet,
  Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { acceptInvite, board, coordinatorOrigin, projects, validInvite,
  type BoardCard, type TeamBoard, type TeamConnection, type TeamProject } from './src/team-api';

const CONNECTION_KEY = 'branchloom-mobile-connection-v1';
const PENDING_KEY = 'branchloom-mobile-pending-join-v1';
const palette = { canvas: '#f6f5f2', paper: '#fff', ink: '#25262a', muted: '#74736e',
  line: '#d8d5ce', accent: '#585078', quiet: '#eeece7', danger: '#a54b47' };
type PendingJoin = { origin: string; secret: string; displayName: string; credential: string; requestId: string };

async function randomSecret(): Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = await Crypto.getRandomBytesAsync(32);
  let bits = 0;
  let buffer = 0;
  let value = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) { bits -= 6; value += alphabet[(buffer >>> bits) & 63]; }
  }
  if (bits) value += alphabet[(buffer << (6 - bits)) & 63];
  return value;
}

function readableTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '—';
}

function Action({ label, onPress, subdued = false, disabled = false }: {
  label: string; onPress: () => void; subdued?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={[styles.action, subdued && styles.actionQuiet, disabled && styles.disabled]}>
    <Text style={[styles.actionText, subdued && styles.actionQuietText]}>{label}</Text>
  </Pressable>;
}

function Card({ card, onPress }: { card: BoardCard; onPress: () => void }) {
  const actor = card.memberRun?.actorName;
  return <Pressable accessibilityRole="button" onPress={onPress} style={styles.card}>
    <View style={styles.cardTop}>
      <Text style={styles.cardTitle} numberOfLines={2}>{card.title}</Text>
      {card.priority !== 'none' && <Text style={[styles.priority, card.priority === 'urgent' && styles.urgent]}>
        {card.priority}</Text>}
    </View>
    {(actor || card.runningSince) && <Text style={styles.cardMeta}>
      {actor ? `${actor} · ${card.memberRun?.state}` : 'Local agent running'}
    </Text>}
  </Pressable>;
}

export default function App() {
  const [connection, setConnection] = useState<TeamConnection | null>(null);
  const [pending, setPending] = useState<PendingJoin | null>(null);
  const [address, setAddress] = useState('');
  const [secret, setSecret] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [projectList, setProjectList] = useState<TeamProject[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<TeamBoard | null>(null);
  const [selectedCard, setSelectedCard] = useState<BoardCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshSerial = useRef(0);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (!await SecureStore.isAvailableAsync()) throw new Error('Secure storage is unavailable on this device.');
        const [saved, waiting] = await Promise.all([
          SecureStore.getItemAsync(CONNECTION_KEY), SecureStore.getItemAsync(PENDING_KEY),
        ]);
        if (!active) return;
        if (saved) setConnection(JSON.parse(saved) as TeamConnection);
        if (waiting) {
          const value = JSON.parse(waiting) as PendingJoin;
          setPending(value); setAddress(value.origin); setSecret(value.secret); setDisplayName(value.displayName);
        }
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : 'Could not open secure storage.'); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async (current: TeamConnection, desiredProject: string | null) => {
    const serial = ++refreshSerial.current;
    try {
      const found = await projects(current);
      if (serial !== refreshSerial.current) return;
      setProjectList(found);
      const next = found.some((entry) => entry.id === desiredProject) ? desiredProject : found[0]?.id ?? null;
      setProjectId(next);
      if (!next) { setSnapshot(null); setError(null); return; }
      const fresh = await board(current, next);
      if (serial !== refreshSerial.current) return;
      setSnapshot(fresh);
      setSelectedCard((previous) => previous ? fresh.cards.find((card) => card.id === previous.id) ?? null : null);
      setError(null);
    } catch (cause) {
      if (serial !== refreshSerial.current) return;
      const message = cause instanceof Error ? cause.message : 'Could not refresh the team.';
      if (/revoked or denied/.test(message)) {
        await SecureStore.deleteItemAsync(CONNECTION_KEY);
        setConnection(null); setProjectList([]); setProjectId(null); setSnapshot(null); setSelectedCard(null);
      }
      setError(message);
    }
  }, []);

  useEffect(() => {
    if (!connection) return;
    let active = AppState.currentState === 'active';
    const initial = setTimeout(() => { if (active) void refresh(connection, projectId); }, 0);
    const timer = setInterval(() => { if (active) void refresh(connection, projectId); }, 15_000);
    const listener = AppState.addEventListener('change', (state) => {
      const wasActive = active;
      active = state === 'active';
      if (active && !wasActive) void refresh(connection, projectId);
    });
    return () => { clearTimeout(initial); clearInterval(timer); listener.remove(); };
  }, [connection, projectId, refresh]);

  async function join(): Promise<void> {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      let attempt = pending;
      if (!attempt) {
        validInvite(secret, displayName);
        attempt = { origin: coordinatorOrigin(address), secret: secret.trim(), displayName: displayName.trim(),
          credential: await randomSecret(), requestId: Crypto.randomUUID() };
      }
      if (!pending) { await SecureStore.setItemAsync(PENDING_KEY, JSON.stringify(attempt)); setPending(attempt); }
      const joined = await acceptInvite(attempt);
      await SecureStore.setItemAsync(CONNECTION_KEY, JSON.stringify(joined));
      await SecureStore.deleteItemAsync(PENDING_KEY);
      setPending(null); setSecret(''); setConnection(joined);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not join this team.'); }
    finally { setBusy(false); }
  }

  async function clearJoin(): Promise<void> {
    await SecureStore.deleteItemAsync(PENDING_KEY);
    setPending(null); setSecret(''); setError(null);
  }

  async function disconnect(): Promise<void> {
    refreshSerial.current += 1;
    await SecureStore.deleteItemAsync(CONNECTION_KEY);
    setConnection(null); setProjectId(null); setProjectList([]); setSnapshot(null); setSelectedCard(null);
  }

  const selectedProjectName = useMemo(() => projectList.find((entry) => entry.id === projectId)?.name, [projectList, projectId]);
  if (loading) return <SafeAreaView style={styles.root}><StatusBar style="dark" /><Text style={styles.loading}>Opening Branchloom…</Text></SafeAreaView>;
  return <SafeAreaView style={styles.root}>
    <StatusBar style="dark" />
    <View style={styles.header}>
      <Text style={styles.brand}>branchloom</Text>
      <Text style={styles.headerAside}>TEAM · MOBILE</Text>
    </View>
    {!connection ? <ScrollView contentContainerStyle={styles.joinBody} keyboardShouldPersistTaps="handled">
      <Text style={styles.hero}>Your team, at a glance.</Text>
      <Text style={styles.description}>Join a Branchloom workspace to read its projects, board and reported agent activity.</Text>
      <Text style={styles.fieldLabel}>Coordinator address</Text>
      <TextInput autoCapitalize="none" autoCorrect={false} keyboardType="url" value={address} onChangeText={setAddress}
        editable={!pending} placeholder="https://your-team.example.com" style={styles.input} />
      <Text style={styles.fieldLabel}>Invitation code</Text>
      <TextInput autoCapitalize="none" autoCorrect={false} value={secret} onChangeText={setSecret}
        editable={!pending} secureTextEntry placeholder="From your team owner" style={styles.input} />
      <Text style={styles.fieldLabel}>Your name</Text>
      <TextInput value={displayName} onChangeText={setDisplayName} editable={!pending}
        placeholder="Name shown to your team" style={styles.input} />
      {error && <Text style={styles.error}>{error}</Text>}
      <Action label={busy ? 'Connecting…' : pending ? 'Retry invitation' : 'Join team'} onPress={() => void join()} disabled={busy} />
      {pending && <Action label="Use a different invitation" onPress={() => void clearJoin()} subdued />}
      <Text style={styles.footnote}>A Tailscale Serve address works only while both devices are connected to the same tailnet and the owner hosts the team. This app stores its member key in iOS secure storage.</Text>
    </ScrollView> : <>
      <View style={styles.projectHeader}>
        <Text style={styles.eyebrow}>WORKSPACE</Text>
        <Text style={styles.heading}>{selectedProjectName ?? 'Projects'}</Text>
        <Text style={styles.subtle}>{connection.displayName} · read only on iPhone</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.projectTabs}>
        {projectList.map((project) => <Pressable key={project.id} accessibilityRole="tab"
          accessibilityState={{ selected: project.id === projectId }}
          onPress={() => { setProjectId(project.id); setSnapshot(null); }}
          style={[styles.projectTab, project.id === projectId && styles.projectTabActive]}>
          <Text style={[styles.projectTabText, project.id === projectId && styles.projectTabTextActive]}>{project.name}</Text>
        </Pressable>)}
      </ScrollView>
      <ScrollView style={styles.boardScroll} contentContainerStyle={styles.boardBody}
        refreshControl={<RefreshControl refreshing={busy} onRefresh={() => {
          setBusy(true); void refresh(connection, projectId).finally(() => setBusy(false));
        }} />}>
        {error && <Text style={styles.error}>{error}{snapshot ? ' · Last confirmed board shown below.' : ''}</Text>}
        {snapshot ? <>
          <View style={styles.boardIntro}>
            <Text style={styles.sectionTitle}>Board</Text>
            <Text style={styles.subtle}>{snapshot.cards.length} tasks · checked {readableTime(snapshot.observedAt)}</Text>
          </View>
          {snapshot.columns.map((column) => {
            const cards = snapshot.cards.filter((card) => card.columnId === column.id);
            return <View key={column.id} style={styles.column}>
              <View style={styles.columnHead}><Text style={styles.columnTitle}>{column.name}</Text>
                <Text style={styles.count}>{cards.length}</Text></View>
              {cards.length ? cards.map((card) => <Card key={card.id} card={card} onPress={() => setSelectedCard(card)} />)
                : <Text style={styles.empty}>No tasks here</Text>}
            </View>;
          })}
          {snapshot.truncated && <Text style={styles.footnote}>The coordinator returned its first 200 cards. Open desktop Branchloom for the full board.</Text>}
          {snapshot.recentMemberRuns.length > 0 && <View style={styles.activity}>
            <Text style={styles.sectionTitle}>Recent agent reports</Text>
            {snapshot.recentMemberRuns.map((run) => <Text key={`${run.cardId}-${run.updatedAt}`} style={styles.activityRow}>
              {run.actorName} · {run.state} · {readableTime(run.updatedAt)}
            </Text>)}
          </View>}
        </> : !error ? <Text style={styles.emptyLarge}>Loading your team board…</Text> : null}
        <Action label="Disconnect this phone" onPress={() => void disconnect()} subdued />
      </ScrollView>
      {selectedCard && <View style={styles.sheet}>
        <View style={styles.sheetHead}><Text style={styles.eyebrow}>TASK</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close task" onPress={() => setSelectedCard(null)}>
            <Text style={styles.close}>Close</Text></Pressable></View>
        <Text style={styles.sheetTitle}>{selectedCard.title}</Text>
        <Text style={styles.subtle}>Priority: {selectedCard.priority}</Text>
        {selectedCard.memberRun && <Text style={styles.sheetStatus}>
          {selectedCard.memberRun.actorName} · {selectedCard.memberRun.state} · reported {readableTime(selectedCard.memberRun.updatedAt)}
        </Text>}
        <Text style={styles.footnote}>This is the last state reported to the coordinator. It is not a live transcript or verified completion.</Text>
      </View>}
    </>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.canvas },
  loading: { margin: 28, color: palette.ink, fontSize: 16 },
  header: { minHeight: 55, paddingHorizontal: 22, borderBottomWidth: 1, borderColor: palette.line,
    backgroundColor: palette.paper, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { fontSize: 19, fontWeight: '700', letterSpacing: -0.5, color: palette.ink },
  headerAside: { fontSize: 10, fontWeight: '700', letterSpacing: 1.3, color: palette.muted },
  joinBody: { padding: 24, paddingTop: 55, paddingBottom: 55 },
  hero: { fontSize: 31, fontWeight: '600', letterSpacing: -1, color: palette.ink, marginBottom: 8 },
  description: { fontSize: 15, lineHeight: 22, color: palette.muted, marginBottom: 33 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: palette.ink, marginBottom: 8, marginTop: 12 },
  input: { height: 49, backgroundColor: palette.paper, borderWidth: 1, borderColor: palette.line,
    borderRadius: 10, paddingHorizontal: 14, fontSize: 14, color: palette.ink },
  action: { backgroundColor: palette.ink, minHeight: 47, borderRadius: 10, paddingHorizontal: 18,
    alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  actionQuiet: { backgroundColor: palette.quiet }, disabled: { opacity: 0.5 },
  actionText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  actionQuietText: { color: palette.ink }, footnote: { color: palette.muted, fontSize: 12, lineHeight: 18, marginTop: 20 },
  error: { color: palette.danger, fontSize: 13, lineHeight: 19, marginVertical: 11 },
  projectHeader: { paddingHorizontal: 22, paddingTop: 22, paddingBottom: 16 },
  eyebrow: { color: palette.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.3 },
  heading: { color: palette.ink, fontSize: 26, fontWeight: '600', letterSpacing: -0.7, marginTop: 6 },
  subtle: { color: palette.muted, fontSize: 12, marginTop: 5 },
  projectTabs: { paddingHorizontal: 18, paddingBottom: 12, gap: 8 },
  projectTab: { borderWidth: 1, borderColor: palette.line, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8 },
  projectTabActive: { backgroundColor: palette.ink, borderColor: palette.ink },
  projectTabText: { color: palette.ink, fontSize: 12 }, projectTabTextActive: { color: '#fff' },
  boardScroll: { flex: 1 }, boardBody: { paddingHorizontal: 20, paddingTop: 9, paddingBottom: 40 },
  boardIntro: { marginBottom: 16 }, sectionTitle: { fontSize: 17, fontWeight: '700', color: palette.ink },
  column: { marginBottom: 18 }, columnHead: { borderBottomWidth: 1, borderColor: palette.line,
    flexDirection: 'row', alignItems: 'center', gap: 9, paddingBottom: 8, marginBottom: 7 },
  columnTitle: { color: palette.ink, fontSize: 14, fontWeight: '700' },
  count: { color: palette.muted, fontSize: 11 },
  card: { backgroundColor: palette.paper, borderWidth: 1, borderColor: palette.line, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 12, marginTop: 7 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  cardTitle: { flex: 1, color: palette.ink, fontSize: 14, fontWeight: '600', lineHeight: 20 },
  priority: { color: palette.accent, fontSize: 11, textTransform: 'capitalize' },
  urgent: { color: palette.danger }, cardMeta: { color: palette.muted, fontSize: 11, marginTop: 9 },
  empty: { color: palette.muted, fontSize: 12, paddingVertical: 11 },
  emptyLarge: { color: palette.muted, fontSize: 14, marginTop: 25 },
  activity: { borderTopWidth: 1, borderColor: palette.line, paddingTop: 14, marginTop: 8 },
  activityRow: { fontSize: 12, color: palette.muted, paddingTop: 9 },
  sheet: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: palette.paper,
    borderTopWidth: 1, borderColor: palette.line, borderTopLeftRadius: 18, borderTopRightRadius: 18,
    paddingHorizontal: 22, paddingTop: 19, paddingBottom: 34 },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between' }, close: { color: palette.accent, fontSize: 13 },
  sheetTitle: { color: palette.ink, fontSize: 20, fontWeight: '700', marginVertical: 14 },
  sheetStatus: { color: palette.ink, fontSize: 13, marginTop: 16 },
});
