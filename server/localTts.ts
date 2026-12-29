import { spawn } from 'child_process';
import type {
  AppSettings,
  LocalServerKind,
  LocalTtsEngineInfo,
  LocalTtsTestResult,
  VoiceOption,
} from '../src/types.ts';
import { stripWavHeaderIfPresent, TTS_SAMPLE_RATE } from './tts.ts';
import { getEffectiveSecret, isEnvSecretSet } from './secrets.ts';

const BUILTIN_GEMINI_VOICES = new Set(['Kore', 'Charon', 'Zephyr', 'Puck', 'Fenrir', 'Talia']);

export function isSafeLocalVoiceId(voiceId: string): boolean {
  return /^[a-zA-Z0-9_.+-]{1,80}$/.test(voiceId.trim());
}

const KOKORO_PREFIX_INFO: Record<string, { accent: string; language: string; gender: 'female' | 'male'; label: string }> = {
  af: { accent: 'American', language: 'en-US', gender: 'female', label: 'American female' },
  am: { accent: 'American', language: 'en-US', gender: 'male', label: 'American male' },
  bf: { accent: 'British', language: 'en-GB', gender: 'female', label: 'British female' },
  bm: { accent: 'British', language: 'en-GB', gender: 'male', label: 'British male' },
  ef: { accent: 'Spanish', language: 'es', gender: 'female', label: 'Spanish female' },
  em: { accent: 'Spanish', language: 'es', gender: 'male', label: 'Spanish male' },
  ff: { accent: 'French', language: 'fr-FR', gender: 'female', label: 'French female' },
  hf: { accent: 'Hindi', language: 'hi', gender: 'female', label: 'Hindi female' },
  hm: { accent: 'Hindi', language: 'hi', gender: 'male', label: 'Hindi male' },
  if: { accent: 'Italian', language: 'it', gender: 'female', label: 'Italian female' },
  im: { accent: 'Italian', language: 'it', gender: 'male', label: 'Italian male' },
  jf: { accent: 'Japanese', language: 'ja', gender: 'female', label: 'Japanese female' },
  jm: { accent: 'Japanese', language: 'ja', gender: 'male', label: 'Japanese male' },
  pf: { accent: 'Portuguese', language: 'pt-BR', gender: 'female', label: 'Portuguese female' },
  pm: { accent: 'Portuguese', language: 'pt-BR', gender: 'male', label: 'Portuguese male' },
  zf: { accent: 'Mandarin', language: 'zh', gender: 'female', label: 'Mandarin female' },
  zm: { accent: 'Mandarin', language: 'zh', gender: 'male', label: 'Mandarin male' },
};

export const KOKORO_VOICE_CATALOG: VoiceOption[] = [
  { id: 'af_heart', name: 'Heart', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Warm, balanced, natural', bestFor: 'General fiction & memoirs', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin' },
  { id: 'af_bella', name: 'Bella', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Clear, expressive, smooth', bestFor: 'Novels & storytelling', sampleLine: 'The lantern swayed gently as she turned to the first page of the journal.', kind: 'builtin' },
  { id: 'af_sarah', name: 'Sarah', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Calm, articulate, poised', bestFor: 'Non-fiction & essays', sampleLine: 'Long before sunrise, the observatory doors opened to a crisp mountain sky.', kind: 'builtin' },
  { id: 'af_nicole', name: 'Nicole', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Soft, intimate, relaxed', bestFor: 'Bedtime & reflective reads', sampleLine: 'Rain tapped lightly against the glass while the room settled into quiet.', kind: 'builtin' },
  { id: 'af_sky', name: 'Sky', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Light, crisp, approachable', bestFor: 'Contemporary fiction & guides', sampleLine: 'Follow the trail past the stone bridge and listen for the shifting tide.', kind: 'builtin' },
  { id: 'af_nova', name: 'Nova', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Bright, confident, steady', bestFor: 'Modern prose & tech books', sampleLine: 'Every breakthrough begins with a clear question and patient attention.', kind: 'builtin' },
  { id: 'af_aoede', name: 'Aoede', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Lyrical, gentle, flowing', bestFor: 'Literary fiction & poetry', sampleLine: 'Across the valley, shadows lengthened softly over the old cedar fence.', kind: 'builtin' },
  { id: 'af_kore', name: 'Kore', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Grounded, clear, warm', bestFor: 'Biographies & narrative', sampleLine: 'She kept the folded letter tucked inside the coat pocket all winter.', kind: 'builtin' },
  { id: 'af_jessica', name: 'Jessica', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Conversational, upbeat', bestFor: 'Dialogue & light fiction', sampleLine: 'Nobody expected the map to lead straight back to the village square.', kind: 'builtin' },
  { id: 'af_river', name: 'River', genderLabel: 'American female', accent: 'American', gender: 'female', language: 'en-US', tone: 'Even, understated, calm', bestFor: 'Essays & study material', sampleLine: 'In the quiet margins of the manuscript lay notes from another century.', kind: 'builtin' },
  { id: 'am_adam', name: 'Adam', genderLabel: 'American male', accent: 'American', gender: 'male', language: 'en-US', tone: 'Classic, steady, resonant', bestFor: 'History & non-fiction', sampleLine: 'The archives lay silent beneath the lantern while the century turned.', kind: 'builtin' },
  { id: 'am_michael', name: 'Michael', genderLabel: 'American male', accent: 'American', gender: 'male', language: 'en-US', tone: 'Warm, conversational, clear', bestFor: 'Memoirs & fiction', sampleLine: 'He paused by the station door and checked the timetable one last time.', kind: 'builtin' },
  { id: 'am_fenrir', name: 'Fenrir', genderLabel: 'American male', accent: 'American', gender: 'male', language: 'en-US', tone: 'Deep, dramatic, measured', bestFor: 'Thrillers & epics', sampleLine: 'Far beyond the glass observatory, silver traced the edge of the ridge.', kind: 'builtin' },
  { id: 'am_puck', name: 'Puck', genderLabel: 'American male', accent: 'American', gender: 'male', language: 'en-US', tone: 'Lively, nimble, expressive', bestFor: 'Adventure & YA fiction', sampleLine: 'The compass needle spun three full turns before settling due north.', kind: 'builtin' },
  { id: 'am_echo', name: 'Echo', genderLabel: 'American male', accent: 'American', gender: 'male', language: 'en-US', tone: 'Smooth, composed, neutral', bestFor: 'Science & documentaries', sampleLine: 'Each signal traveled thousands of miles before reaching the coastal array.', kind: 'builtin' },
  { id: 'am_liam', name: 'Liam', genderLabel: 'American male', accent: 'American', gender: 'male', language: 'en-US', tone: 'Natural, crisp, friendly', bestFor: 'Guides & everyday reading', sampleLine: 'Morning light spilled over the desk as he opened the next chapter.', kind: 'builtin' },
  { id: 'am_onyx', name: 'Onyx', genderLabel: 'American male', accent: 'American', gender: 'male', language: 'en-US', tone: 'Low, rich, authoritative', bestFor: 'Mystery & literary classics', sampleLine: 'Three sharp knocks echoed through the empty corridor at midnight.', kind: 'builtin' },
  { id: 'bf_emma', name: 'Emma', genderLabel: 'British female', accent: 'British', gender: 'female', language: 'en-GB', tone: 'Polished, warm, articulate', bestFor: 'Classics & literary novels', sampleLine: 'The garden path curved beneath the oaks toward the quiet stone terrace.', kind: 'builtin' },
  { id: 'bf_isabella', name: 'Isabella', genderLabel: 'British female', accent: 'British', gender: 'female', language: 'en-GB', tone: 'Gentle, refined, clear', bestFor: 'Period fiction & essays', sampleLine: 'Tea had scarcely cooled before the post arrived with startling news.', kind: 'builtin' },
  { id: 'bf_alice', name: 'Alice', genderLabel: 'British female', accent: 'British', gender: 'female', language: 'en-GB', tone: 'Bright, poised, engaging', bestFor: 'Contemporary fiction', sampleLine: 'From the hilltop lane, the entire harbour sparkled after the squall.', kind: 'builtin' },
  { id: 'bf_lily', name: 'Lily', genderLabel: 'British female', accent: 'British', gender: 'female', language: 'en-GB', tone: 'Delicate, expressive, crisp', bestFor: 'Short stories & memoirs', sampleLine: 'She remembered the bookshop smell of cedar shelves and damp coats.', kind: 'builtin' },
  { id: 'bm_george', name: 'George', genderLabel: 'British male', accent: 'British', gender: 'male', language: 'en-GB', tone: 'Measured, cultured, warm', bestFor: 'History & classic novels', sampleLine: 'Across the fog-bound estuary, the bell buoy sounded twice in warning.', kind: 'builtin' },
  { id: 'bm_fable', name: 'Fable', genderLabel: 'British male', accent: 'British', gender: 'male', language: 'en-GB', tone: 'Storyteller, nuanced, rich', bestFor: 'Fantasy & folklore', sampleLine: 'Behind the iron gate lay a courtyard forgotten for two hundred years.', kind: 'builtin' },
  { id: 'bm_lewis', name: 'Lewis', genderLabel: 'British male', accent: 'British', gender: 'male', language: 'en-GB', tone: 'Calm, scholarly, clear', bestFor: 'Philosophy & non-fiction', sampleLine: 'Progress often arrives quietly, long after the debate has moved on.', kind: 'builtin' },
  { id: 'bm_daniel', name: 'Daniel', genderLabel: 'British male', accent: 'British', gender: 'male', language: 'en-GB', tone: 'Crisp, modern, steady', bestFor: 'Journalism & biographies', sampleLine: 'By November, the expedition had mapped every ridge along the fjord.', kind: 'builtin' },
];

const KOKORO_CATALOG_MAP = new Map(KOKORO_VOICE_CATALOG.map((v) => [v.id, v]));

const VOICESTUDIO_DEFAULT_ALIASES: VoiceOption[] = [
  { id: 'default', name: 'Default', genderLabel: 'Engine default', accent: 'Other', gender: 'neutral', tone: 'Active VoiceStudio engine default', bestFor: 'Quick narration', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin', profileKind: 'alias' },
  { id: 'alloy', name: 'Alloy', genderLabel: 'Alias', accent: 'Other', gender: 'neutral', tone: 'OpenAI compatibility alias', bestFor: 'General narration', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin', profileKind: 'alias' },
  { id: 'echo', name: 'Echo', genderLabel: 'Alias', accent: 'Other', gender: 'neutral', tone: 'OpenAI compatibility alias', bestFor: 'General narration', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin', profileKind: 'alias' },
  { id: 'fable', name: 'Fable', genderLabel: 'Alias', accent: 'Other', gender: 'neutral', tone: 'OpenAI compatibility alias', bestFor: 'Storytelling', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin', profileKind: 'alias' },
  { id: 'nova', name: 'Nova', genderLabel: 'Alias', accent: 'Other', gender: 'neutral', tone: 'OpenAI compatibility alias', bestFor: 'Modern prose', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin', profileKind: 'alias' },
  { id: 'onyx', name: 'Onyx', genderLabel: 'Alias', accent: 'Other', gender: 'neutral', tone: 'OpenAI compatibility alias', bestFor: 'Dramatic reads', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin', profileKind: 'alias' },
  { id: 'shimmer', name: 'Shimmer', genderLabel: 'Alias', accent: 'Other', gender: 'neutral', tone: 'OpenAI compatibility alias', bestFor: 'Light fiction', sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.', kind: 'builtin', profileKind: 'alias' },
];

export const VOICESTUDIO_DESIGN_CATEGORIES = [
  'gender',
  'age',
  'pitch',
  'style',
  'accent',
  'dialect',
] as const;

export function formatLocalVoiceOption(voiceId: string): VoiceOption {
  const id = voiceId.trim();
  const curated = KOKORO_CATALOG_MAP.get(id);
  if (curated) return curated;

  if (id.includes('+')) {
    const parts = id.split('+').map((p) => p.trim()).filter(Boolean);
    return {
      id,
      name: parts.map((p) => formatLocalVoiceOption(p).name).join(' + '),
      genderLabel: 'Voice blend',
      accent: 'Other',
      gender: 'neutral',
      tone: 'Custom Kokoro blend',
      bestFor: 'Mixed vocal timbre',
      sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.',
      kind: 'builtin',
    };
  }

  const match = id.match(/^([a-z]{2})_(.+)$/i);
  if (match) {
    const prefix = match[1].toLowerCase();
    const rawName = match[2].replace(/[-_]+/g, ' ');
    const info = KOKORO_PREFIX_INFO[prefix];
    const displayName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
    if (info) {
      return {
        id,
        name: displayName,
        genderLabel: info.label,
        accent: info.accent,
        gender: info.gender,
        language: info.language,
        tone: 'Local TTS voice',
        bestFor: 'General narration',
        sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.',
        kind: 'builtin',
      };
    }
  }

  const pretty = id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    id,
    name: pretty,
    genderLabel: 'Local voice',
    accent: 'Other',
    gender: 'neutral',
    tone: 'Server-provided voice',
    bestFor: 'General narration',
    sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.',
    kind: 'builtin',
  };
}

function guessServerKindFromSettings(settings: AppSettings): LocalServerKind {
  const model = (settings.localTtsModel || '').toLowerCase();
  const url = (settings.localTtsUrl || '').toLowerCase();
  if (model.includes('voicestudio') || model.includes('omnivoice') || model.includes('tts-1') || /:3900\b/.test(url)) {
    return 'voicestudio';
  }
  if (model.includes('kokoro') || /:8880\b/.test(url)) {
    return 'kokoro';
  }
  return 'generic';
}

interface VoiceStudioProfileRaw {
  profile_id?: unknown;
  id?: unknown;
  name?: unknown;
  kind?: unknown;
  language?: unknown;
  ref_text?: unknown;
  instruct?: unknown;
  created_at?: unknown;
}

function parseEngines(raw: unknown): LocalTtsEngineInfo[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const engines: LocalTtsEngineInfo[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const name = typeof rec.name === 'string' ? rec.name.trim() : id;
    if (!id && !name) continue;
    engines.push({
      id: id || name,
      name: name || id,
      cloning: typeof rec.cloning === 'boolean' ? rec.cloning : undefined,
      devices: Array.isArray(rec.devices)
        ? rec.devices.filter((d): d is string => typeof d === 'string').slice(0, 8)
        : undefined,
    });
  }
  return engines.length > 0 ? engines : undefined;
}

interface CachedLocalCatalog {
  url: string;
  fetchedAt: number;
  voices: VoiceOption[];
  serverKind: LocalServerKind;
  engines?: LocalTtsEngineInfo[];
}

let cachedLocalCatalog: CachedLocalCatalog | null = null;
const LOCAL_VOICES_CACHE_MS = 60_000;

export function invalidateLocalVoicesCache(): void {
  cachedLocalCatalog = null;
}

function isVoiceStudioActive(settings: AppSettings, checkedBaseUrl?: string): boolean {
  if (checkedBaseUrl && cachedLocalCatalog && cachedLocalCatalog.url === checkedBaseUrl) {
    return cachedLocalCatalog.serverKind === 'voicestudio';
  }
  return guessServerKindFromSettings(settings) === 'voicestudio';
}

export async function buildLocalVoiceCatalog(
  settings: AppSettings,
  forceRefresh = false,
): Promise<{
  voices: VoiceOption[];
  source: 'live' | 'catalog';
  serverKind: LocalServerKind;
  engines?: LocalTtsEngineInfo[];
}> {
  const hintedKind = guessServerKindFromSettings(settings);
  const rawUrl = (settings.localTtsUrl || '').trim();
  const checked = rawUrl ? validateLocalTtsUrl(rawUrl) : null;
  const defaultId =
    (settings.localTtsVoice || '').trim() || (hintedKind === 'voicestudio' ? 'default' : 'af_heart');

  if (
    checked?.ok &&
    !forceRefresh &&
    cachedLocalCatalog &&
    cachedLocalCatalog.url === checked.baseUrl &&
    Date.now() - cachedLocalCatalog.fetchedAt < LOCAL_VOICES_CACHE_MS
  ) {
    const baseList = [...cachedLocalCatalog.voices];
    if (defaultId && !baseList.some((v) => v.id === defaultId)) {
      baseList.unshift(formatLocalVoiceOption(defaultId));
    }
    return {
      voices: baseList,
      source: 'live',
      serverKind: cachedLocalCatalog.serverKind,
      engines: cachedLocalCatalog.engines,
    };
  }

  let resolvedVoices: VoiceOption[] | null = null;
  let source: 'live' | 'catalog' = 'catalog';
  let serverKind: LocalServerKind = hintedKind;
  let engines: LocalTtsEngineInfo[] | undefined;

  if (checked?.ok) {
    const headers = getLocalAuthHeaders();
    const profileMap = new Map<string, VoiceStudioProfileRaw>();
    let profilesEndpointResponded = false;

    const [voicesRes, profilesRes] = await Promise.allSettled([
      fetch(`${checked.baseUrl}/v1/audio/voices`, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }),
      fetch(`${checked.baseUrl}/profiles`, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      }),
    ]);

    if (profilesRes.status === 'fulfilled' && profilesRes.value.ok) {
      try {
        const pData = await profilesRes.value.json();
        const pList = Array.isArray(pData)
          ? pData
          : pData && typeof pData === 'object' && Array.isArray((pData as { profiles?: unknown }).profiles)
            ? (pData as { profiles: unknown[] }).profiles
            : null;
        if (pList) {
          profilesEndpointResponded = true;
          serverKind = 'voicestudio';
          for (const raw of pList) {
            if (!raw || typeof raw !== 'object') continue;
            const rec = raw as VoiceStudioProfileRaw;
            const pid =
              typeof rec.profile_id === 'string'
                ? rec.profile_id.trim()
                : typeof rec.id === 'string'
                  ? rec.id.trim()
                  : '';
            if (pid && isSafeLocalVoiceId(pid)) {
              profileMap.set(pid, rec);
            }
          }
        }
      } catch {
        // Ignore non-JSON /profiles responses (e.g. non-VoiceStudio servers)
      }
    }

    const parsedVoiceOptions: VoiceOption[] = [];
    const seenIds = new Set<string>();

    const addProfileOption = (id: string, raw: VoiceStudioProfileRaw) => {
      if (seenIds.has(id)) return;
      seenIds.add(id);
      const kindVal = raw.kind === 'design' ? 'design' : raw.kind === 'clone' ? 'clone' : 'profile';
      const displayName =
        typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
      const lang =
        typeof raw.language === 'string' && raw.language.trim() ? raw.language.trim() : undefined;
      const instruct =
        typeof raw.instruct === 'string' && raw.instruct.trim() ? raw.instruct.trim() : undefined;
      const refText =
        typeof raw.ref_text === 'string' && raw.ref_text.trim() ? raw.ref_text.trim() : undefined;
      parsedVoiceOptions.push({
        id,
        name: displayName,
        genderLabel:
          kindVal === 'design'
            ? 'Designed profile'
            : kindVal === 'clone'
              ? 'Cloned profile'
              : 'Saved profile',
        accent: 'Other',
        gender: 'neutral',
        language: lang && lang !== 'Auto' ? lang : undefined,
        tone:
          instruct ||
          (kindVal === 'design'
            ? 'VoiceStudio voice design'
            : 'VoiceStudio cloned voice'),
        bestFor: lang && lang !== 'Auto' ? `${lang} narration` : 'Custom audiobook narration',
        sampleLine:
          refText?.slice(0, 180) ||
          'Every morning brought a quiet invitation to see the familiar harbor in new light.',
        instruct,
        referenceTranscript: refText,
        kind: 'builtin',
        profileKind: kindVal,
        createdAt: typeof raw.created_at === 'string' ? raw.created_at : undefined,
      });
    };

    if (voicesRes.status === 'fulfilled' && voicesRes.value.ok) {
      try {
        const data = (await voicesRes.value.json()) as {
          voices?: unknown;
          data?: unknown;
          engines?: unknown;
        };
        const parsedEngines = parseEngines(data?.engines);
        if (parsedEngines) {
          engines = parsedEngines;
          serverKind = 'voicestudio';
        }
        const list = Array.isArray(data?.voices)
          ? data.voices
          : Array.isArray(data?.data)
            ? data.data
            : null;
        if (list) {
          for (const item of list) {
            if (typeof item === 'string' && isSafeLocalVoiceId(item)) {
              const id = item.trim();
              if (seenIds.has(id)) continue;
              seenIds.add(id);
              const prof = profileMap.get(id);
              if (prof) addProfileOption(id, prof);
              else parsedVoiceOptions.push(formatLocalVoiceOption(id));
            } else if (item && typeof item === 'object') {
              const rec = item as Record<string, unknown>;
              const hasVoiceId = typeof rec.voice_id === 'string';
              if (hasVoiceId) serverKind = 'voicestudio';
              const rawId = hasVoiceId
                ? (rec.voice_id as string)
                : typeof rec.id === 'string'
                  ? rec.id
                  : typeof rec.name === 'string'
                    ? rec.name
                    : '';
              const id = rawId.trim();
              if (!id || !isSafeLocalVoiceId(id) || seenIds.has(id)) continue;

              const prof = profileMap.get(id);
              if (prof) {
                addProfileOption(id, prof);
                continue;
              }

              const typeField = typeof rec.type === 'string' ? rec.type.toLowerCase() : '';
              if (typeField === 'profile' || typeField === 'alias') {
                serverKind = 'voicestudio';
                seenIds.add(id);
                const lang =
                  typeof rec.language === 'string' && rec.language.trim() && rec.language !== 'Auto'
                    ? rec.language.trim()
                    : undefined;
                const displayName =
                  typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : id;
                parsedVoiceOptions.push({
                  id,
                  name: displayName,
                  genderLabel: typeField === 'profile' ? 'Saved profile' : 'Alias',
                  accent: 'Other',
                  gender: 'neutral',
                  language: lang,
                  tone:
                    typeField === 'profile'
                      ? 'VoiceStudio saved voice'
                      : 'OpenAI compatibility alias',
                  bestFor: lang ? `${lang} narration` : 'General narration',
                  sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.',
                  kind: 'builtin',
                  profileKind: typeField === 'profile' ? 'profile' : 'alias',
                });
              } else {
                seenIds.add(id);
                parsedVoiceOptions.push(formatLocalVoiceOption(id));
              }
            }
          }
        }
      } catch {
        // Fall through to profile-only or catalog fallback
      }
    }

    // Ensure any profile from GET /profiles not listed in /v1/audio/voices is still included
    for (const [pid, prof] of profileMap.entries()) {
      if (!seenIds.has(pid)) {
        addProfileOption(pid, prof);
      }
    }

    if (parsedVoiceOptions.length > 0 || profilesEndpointResponded || serverKind === 'voicestudio') {
      // Put saved VoiceStudio profiles before aliases
      if (serverKind === 'voicestudio') {
        parsedVoiceOptions.sort((a, b) => {
          const aProf = a.profileKind === 'clone' || a.profileKind === 'design' || a.profileKind === 'profile';
          const bProf = b.profileKind === 'clone' || b.profileKind === 'design' || b.profileKind === 'profile';
          if (aProf !== bProf) return aProf ? -1 : 1;
          return 0;
        });
        if (parsedVoiceOptions.length === 0) {
          parsedVoiceOptions.push(...VOICESTUDIO_DEFAULT_ALIASES);
        }
      }

      if (parsedVoiceOptions.length > 0) {
        resolvedVoices = parsedVoiceOptions;
        source = 'live';
        cachedLocalCatalog = {
          url: checked.baseUrl,
          fetchedAt: Date.now(),
          voices: resolvedVoices,
          serverKind,
          engines,
        };
      }
    }
  }

  const baseList = resolvedVoices
    ? [...resolvedVoices]
    : serverKind === 'voicestudio'
      ? [...VOICESTUDIO_DEFAULT_ALIASES]
      : [...KOKORO_VOICE_CATALOG];

  if (defaultId && !baseList.some((v) => v.id === defaultId)) {
    baseList.unshift(
      serverKind === 'voicestudio' && defaultId === 'default'
        ? VOICESTUDIO_DEFAULT_ALIASES[0]
        : formatLocalVoiceOption(defaultId),
    );
  }

  return { voices: baseList, source, serverKind, engines };
}

export function hasLocalTtsApiKey(): boolean {
  return Boolean(getEffectiveSecret('localTtsApiKey') || getEffectiveSecret('localTtsPin'));
}

function getLocalAuthHeaders(overrides?: { apiKey?: string; pin?: string }): Record<string, string> {
  const headers: Record<string, string> = {};
  const key =
    isEnvSecretSet('localTtsApiKey')
      ? getEffectiveSecret('localTtsApiKey')
      : overrides?.apiKey?.trim() || getEffectiveSecret('localTtsApiKey');
  const pin =
    isEnvSecretSet('localTtsPin')
      ? getEffectiveSecret('localTtsPin')
      : overrides?.pin?.trim() || getEffectiveSecret('localTtsPin');
  if (key) {
    headers.Authorization = `Bearer ${key}`;
    if (!pin && /^\d{4,8}$/.test(key)) {
      headers['X-VoiceStudio-Pin'] = key;
      headers['X-OmniVoice-Pin'] = key;
    }
  }
  if (pin) {
    headers['X-VoiceStudio-Pin'] = pin;
    headers['X-OmniVoice-Pin'] = pin;
  }
  return headers;
}

function extractNetworkErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const e = err as { code?: unknown; name?: unknown; cause?: unknown };
  if (typeof e.code === 'string' && e.code) return e.code;
  if (e.cause && typeof e.cause === 'object') {
    const c = e.cause as { code?: unknown; name?: unknown };
    if (typeof c.code === 'string' && c.code) return c.code;
    if (typeof c.name === 'string' && c.name) return c.name;
  }
  if (typeof e.name === 'string' && e.name) return e.name;
  return '';
}

function isBlockedMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'metadata' || h === 'metadata.google.internal' || h === 'metadata.azure.internal') {
    return true;
  }
  if (h.startsWith('169.254.') || h.startsWith('fe80:')) {
    return true;
  }
  return false;
}

export function validateLocalTtsUrl(
  raw: string,
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Enter a local TTS server URL (for example http://host.docker.internal:3900 for VoiceStudio or http://kokoro:8880).',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Local TTS URL must be a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials in the URL. Set LOCAL_TTS_API_KEY in .env instead.' };
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    return { ok: false, error: 'Link-local and cloud metadata addresses are not allowed.' };
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/v1\/audio\/speech$/i, '').replace(/\/v1$/i, '');
  const normalized = `${parsed.origin}${pathname}`;
  return { ok: true, baseUrl: normalized };
}

export function resolveLocalVoiceName(requestedVoice: string, settings: AppSettings): string {
  const trimmedReq = (requestedVoice || '').trim();
  if (trimmedReq && !BUILTIN_GEMINI_VOICES.has(trimmedReq)) {
    return trimmedReq;
  }
  const fallback = guessServerKindFromSettings(settings) === 'voicestudio' ? 'default' : 'af_heart';
  return (settings.localTtsVoice || fallback).trim() || fallback;
}

function decodeAudioBufferToPcm(audioBuffer: Buffer, sampleRate = TTS_SAMPLE_RATE): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        'pipe:0',
        '-f',
        's16le',
        '-ar',
        String(sampleRate),
        '-ac',
        '1',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const outChunks: Buffer[] = [];
    let stderr = '';
    proc.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 4096) stderr = stderr.slice(-4096);
    });
    proc.on('error', (err) => reject(new Error(`ffmpeg could not decode local TTS audio: ${err.message}`)));
    proc.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(outChunks));
      else reject(new Error(`ffmpeg decode failed (${code}): ${stderr.trim().slice(-300)}`));
    });
    proc.stdin.on('error', () => {
      // Handled by close listener
    });
    proc.stdin.end(audioBuffer);
  });
}

function readWavSampleRate(buf: Buffer): number | null {
  if (
    buf.length >= 28 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return buf.readUInt32LE(24);
  }
  return null;
}

export async function synthesizeWithLocalTts(opts: {
  text: string;
  voice: string;
  speed: number;
  settings: AppSettings;
  signal?: AbortSignal;
}): Promise<Buffer> {
  const checked = validateLocalTtsUrl(opts.settings.localTtsUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const endpoint = `${checked.baseUrl}/v1/audio/speech`;
  const model = (opts.settings.localTtsModel || 'tts-1').trim() || 'tts-1';
  const voice = resolveLocalVoiceName(opts.voice, opts.settings);
  const speed = Math.max(0.5, Math.min(2.0, opts.speed || 1.0));

  const timeoutSignal = AbortSignal.timeout(120_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

  let res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getLocalAuthHeaders(),
    },
    body: JSON.stringify({
      model,
      input: opts.text,
      voice,
      response_format: 'wav',
      speed,
    }),
    redirect: 'error',
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 400 || res.status === 422) {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getLocalAuthHeaders(),
        },
        body: JSON.stringify({
          model,
          input: opts.text,
          voice,
          response_format: 'mp3',
          speed,
        }),
        redirect: 'error',
        signal,
      });
    }
    if (!res.ok) {
      throw new Error(
        `Local TTS server returned HTTP ${res.status}: ${(errText || res.statusText).slice(0, 240)}`,
      );
    }
  }

  const arrayBuf = await res.arrayBuffer();
  const audioBuf = Buffer.from(arrayBuf);
  if (audioBuf.length === 0) {
    throw new Error('Local TTS server returned an empty audio response.');
  }

  const wavRate = readWavSampleRate(audioBuf);
  if (wavRate === TTS_SAMPLE_RATE) {
    return stripWavHeaderIfPresent(audioBuf);
  }
  return decodeAudioBufferToPcm(audioBuf, TTS_SAMPLE_RATE);
}

export async function streamWithLocalTts(opts: {
  text: string;
  voice: string;
  speed: number;
  settings: AppSettings;
  onChunk: (pcmChunk: Buffer) => void;
  signal?: AbortSignal;
}): Promise<Buffer> {
  const checked = validateLocalTtsUrl(opts.settings.localTtsUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const endpoint = `${checked.baseUrl}/v1/audio/speech`;
  const model = (opts.settings.localTtsModel || 'tts-1').trim() || 'tts-1';
  const voice = resolveLocalVoiceName(opts.voice, opts.settings);
  const speed = Math.max(0.5, Math.min(2.0, opts.speed || 1.0));
  const useVoiceStudioStream = isVoiceStudioActive(opts.settings, checked.baseUrl);

  const timeoutSignal = AbortSignal.timeout(120_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

  const bodyPayload: Record<string, unknown> = {
    model,
    input: opts.text,
    voice,
    response_format: 'pcm',
    speed,
  };
  if (useVoiceStudioStream) {
    bodyPayload.stream_format = 'audio';
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getLocalAuthHeaders(),
    },
    body: JSON.stringify(bodyPayload),
    redirect: 'error',
    signal,
  });

  if (!res.ok) {
    const pcm = await synthesizeWithLocalTts(opts);
    if (!opts.signal?.aborted && pcm.length > 0) {
      opts.onChunk(pcm);
    }
    return pcm;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const looksEncoded =
    contentType.includes('mpeg') ||
    contentType.includes('mp3') ||
    contentType.includes('wav') ||
    contentType.includes('ogg') ||
    contentType.includes('flac') ||
    contentType.includes('mp4');

  if (looksEncoded || !res.body) {
    const raw = Buffer.from(await res.arrayBuffer());
    const wavRate = readWavSampleRate(raw);
    const pcm =
      wavRate === TTS_SAMPLE_RATE
        ? stripWavHeaderIfPresent(raw)
        : await decodeAudioBufferToPcm(raw, TTS_SAMPLE_RATE);
    if (!opts.signal?.aborted && pcm.length > 0) {
      opts.onChunk(pcm);
    }
    return pcm;
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let leftover = Buffer.alloc(0);

  while (true) {
    if (opts.signal?.aborted) break;
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    const merged =
      leftover.length > 0 ? Buffer.concat([leftover, Buffer.from(value)]) : Buffer.from(value);
    const evenLen = merged.length - (merged.length % 2);
    if (evenLen > 0) {
      const slice = merged.subarray(0, evenLen);
      chunks.push(slice);
      opts.onChunk(slice);
    }
    leftover = merged.subarray(evenLen);
  }

  return Buffer.concat(chunks);
}

export async function createVoiceStudioProfile(opts: {
  settings: AppSettings;
  name: string;
  kind: 'clone' | 'design';
  refAudioBuffer?: Buffer;
  refAudioName?: string;
  refAudioMime?: string;
  refText?: string;
  instruct?: string;
  language?: string;
  seed?: number;
  vdStates?: Record<string, string>;
}): Promise<{ profileId: string; name: string; kind: 'clone' | 'design' }> {
  const checked = validateLocalTtsUrl(opts.settings.localTtsUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const fd = new FormData();
  fd.append('name', opts.name.trim().slice(0, 80));
  fd.append('kind', opts.kind);
  fd.append('language', (opts.language || 'Auto').trim().slice(0, 32) || 'Auto');
  if (opts.refText?.trim()) fd.append('ref_text', opts.refText.trim().slice(0, 1000));
  if (opts.instruct?.trim()) fd.append('instruct', opts.instruct.trim().slice(0, 500));
  if (opts.seed !== undefined && Number.isFinite(opts.seed)) {
    fd.append('seed', String(Math.round(opts.seed)));
  }

  if (opts.kind === 'clone') {
    if (!opts.refAudioBuffer || opts.refAudioBuffer.length === 0) {
      throw new Error('Reference audio is required to clone a voice in VoiceStudio.');
    }
    const safeName = (opts.refAudioName || 'reference.wav').replace(/[^a-zA-Z0-9._-]+/g, '_');
    const blob = new Blob([new Uint8Array(opts.refAudioBuffer)], {
      type: opts.refAudioMime || 'audio/wav',
    });
    fd.append('ref_audio', blob, safeName);
  } else {
    const cleanStates: Record<string, string> = {};
    if (opts.vdStates && typeof opts.vdStates === 'object') {
      for (const key of VOICESTUDIO_DESIGN_CATEGORIES) {
        const val = opts.vdStates[key];
        if (typeof val === 'string' && val.trim()) {
          cleanStates[key] = val.trim().slice(0, 64);
        }
      }
    }
    if (Object.keys(cleanStates).length === 0 && !opts.instruct?.trim()) {
      throw new Error('Select at least one voice attribute or enter style instructions.');
    }
    fd.append('vd_states', JSON.stringify(cleanStates));
  }

  const res = await fetch(`${checked.baseUrl}/profiles`, {
    method: 'POST',
    headers: getLocalAuthHeaders(),
    body: fd,
    redirect: 'error',
    signal: AbortSignal.timeout(90_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `VoiceStudio rejected profile creation (HTTP ${res.status}): ${(errText || res.statusText).slice(0, 260)}`,
    );
  }

  const data = (await res.json().catch(() => ({}))) as {
    profile_id?: unknown;
    id?: unknown;
    name?: unknown;
  };
  const profileId =
    typeof data.profile_id === 'string'
      ? data.profile_id
      : typeof data.id === 'string'
        ? data.id
        : '';

  invalidateLocalVoicesCache();
  return {
    profileId,
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : opts.name,
    kind: opts.kind,
  };
}

export async function deleteVoiceStudioProfile(opts: {
  settings: AppSettings;
  profileId: string;
}): Promise<void> {
  const checked = validateLocalTtsUrl(opts.settings.localTtsUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const id = opts.profileId.trim();
  if (!isSafeLocalVoiceId(id)) {
    throw new Error('Invalid VoiceStudio profile ID.');
  }

  const res = await fetch(`${checked.baseUrl}/profiles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getLocalAuthHeaders(),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `VoiceStudio could not delete profile (HTTP ${res.status}): ${(errText || res.statusText).slice(0, 220)}`,
    );
  }

  invalidateLocalVoicesCache();
}

export async function testLocalTtsConnection(
  rawUrl: string,
  authOverrides?: { apiKey?: string; pin?: string },
): Promise<LocalTtsTestResult> {
  const checked = validateLocalTtsUrl(rawUrl);
  if (!checked.ok) {
    return { ok: false, message: checked.error };
  }

  const startedAt = Date.now();
  const headers = getLocalAuthHeaders(authOverrides);
  const voices: string[] = [];
  let serverKind: LocalServerKind = 'generic';
  let engines: LocalTtsEngineInfo[] | undefined;
  let profileCount = 0;

  // Probe VoiceStudio /profiles and OpenAI-compatible /v1/audio/voices in parallel
  const [voicesProbe, profilesProbe] = await Promise.allSettled([
    fetch(`${checked.baseUrl}/v1/audio/voices`, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    }),
    fetch(`${checked.baseUrl}/profiles`, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    }),
  ]);

  let authStatus: number | null = null;
  let lastErrorCode = '';

  const noteProbeStatus = (status: number) => {
    if ((status === 401 || status === 403) && authStatus === null) {
      authStatus = status;
    }
  };

  if (profilesProbe.status === 'fulfilled') {
    if (profilesProbe.value.ok) {
      try {
        const pData = await profilesProbe.value.json();
        if (Array.isArray(pData)) {
          serverKind = 'voicestudio';
          profileCount = pData.length;
        }
      } catch {
        // Ignore non-JSON response
      }
    } else {
      noteProbeStatus(profilesProbe.value.status);
    }
  } else {
    lastErrorCode = lastErrorCode || extractNetworkErrorCode(profilesProbe.reason);
  }

  if (voicesProbe.status === 'fulfilled') {
    if (!voicesProbe.value.ok) {
      noteProbeStatus(voicesProbe.value.status);
    } else {
      const ct = voicesProbe.value.headers.get('content-type') || '';
      if (ct.includes('json')) {
        try {
          const obj = (await voicesProbe.value.json()) as {
            voices?: unknown;
            data?: unknown;
            engines?: unknown;
          };
          const parsedEngines = parseEngines(obj?.engines);
          if (parsedEngines) {
            engines = parsedEngines;
            serverKind = 'voicestudio';
          }
          const list = Array.isArray(obj.voices)
            ? obj.voices
            : Array.isArray(obj.data)
              ? obj.data
              : null;
          if (list) {
            let countedProfiles = 0;
            for (const item of list) {
              if (typeof item === 'string' && item.trim()) {
                voices.push(item.trim());
              } else if (item && typeof item === 'object') {
                const rec = item as Record<string, unknown>;
                if (typeof rec.voice_id === 'string' && rec.voice_id.trim()) {
                  serverKind = 'voicestudio';
                  voices.push(rec.voice_id.trim());
                  if (rec.type === 'profile') countedProfiles++;
                } else if (typeof rec.id === 'string' && rec.id.trim()) {
                  voices.push(rec.id.trim());
                } else if (typeof rec.name === 'string' && rec.name.trim()) {
                  voices.push(rec.name.trim());
                }
              }
            }
            if (countedProfiles > profileCount) profileCount = countedProfiles;
          }
        } catch {
          // Ignore invalid JSON
        }
      }
      const latencyMs = Date.now() - startedAt;
      const uniqueVoices = Array.from(new Set(voices)).slice(0, 120);
      if (serverKind === 'voicestudio') {
        return {
          ok: true,
          endpoint: checked.baseUrl,
          latencyMs,
          voices: uniqueVoices.length > 0 ? uniqueVoices : undefined,
          serverKind: 'voicestudio',
          engines,
          message: `Connected to VoiceStudio (${latencyMs} ms) — ${profileCount} saved profile${profileCount === 1 ? '' : 's'}, ${uniqueVoices.length} total voice${uniqueVoices.length === 1 ? '' : 's'}.`,
        };
      }
      return {
        ok: true,
        endpoint: checked.baseUrl,
        latencyMs,
        voices: uniqueVoices.length > 0 ? uniqueVoices : undefined,
        serverKind: uniqueVoices.some((v) => /^[abefhijpz][fm]_/.test(v)) ? 'kokoro' : 'generic',
        message:
          uniqueVoices.length > 0
            ? `Connected (${latencyMs} ms) — found ${uniqueVoices.length} voice${uniqueVoices.length === 1 ? '' : 's'}.`
            : `Connected to local TTS server (${latencyMs} ms).`,
      };
    }
  } else {
    lastErrorCode = lastErrorCode || extractNetworkErrorCode(voicesProbe.reason);
  }

  if (serverKind === 'voicestudio') {
    const latencyMs = Date.now() - startedAt;
    return {
      ok: true,
      endpoint: checked.baseUrl,
      latencyMs,
      serverKind: 'voicestudio',
      message: `Connected to VoiceStudio (${latencyMs} ms) — ${profileCount} saved profile${profileCount === 1 ? '' : 's'}.`,
    };
  }

  if (authStatus === 401) {
    return {
      ok: false,
      endpoint: checked.baseUrl,
      latencyMs: Date.now() - startedAt,
      serverKind: 'voicestudio',
      message: `Reached ${checked.baseUrl}, but the server returned HTTP 401 (Unauthorized). Enter your VoiceStudio 6-digit Share PIN or API key below (or set LOCAL_TTS_PIN / LOCAL_TTS_API_KEY in .env).`,
    };
  }

  if (authStatus === 403) {
    return {
      ok: false,
      endpoint: checked.baseUrl,
      latencyMs: Date.now() - startedAt,
      serverKind: 'voicestudio',
      message: `Reached ${checked.baseUrl}, but the server returned HTTP 403 (Forbidden). Enable Sharing & Remote Access in VoiceStudio or start it with OMNIVOICE_SERVER_MODE=1 and OMNIVOICE_API_KEY.`,
    };
  }

  for (const probePath of ['/v1/models', '/health']) {
    try {
      const res = await fetch(`${checked.baseUrl}${probePath}`, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const latencyMs = Date.now() - startedAt;
        return {
          ok: true,
          endpoint: checked.baseUrl,
          latencyMs,
          serverKind: 'generic',
          message: `Connected to local TTS server (${latencyMs} ms).`,
        };
      }
      noteProbeStatus(res.status);
    } catch (err) {
      lastErrorCode = lastErrorCode || extractNetworkErrorCode(err);
    }
  }

  if (authStatus === 401) {
    return {
      ok: false,
      endpoint: checked.baseUrl,
      latencyMs: Date.now() - startedAt,
      message: `Reached ${checked.baseUrl}, but it returned HTTP 401 (Unauthorized). Enter your API key or PIN below (or set LOCAL_TTS_API_KEY / LOCAL_TTS_PIN in .env).`,
    };
  }

  const latencyMs = Date.now() - startedAt;
  if (lastErrorCode === 'ECONNREFUSED') {
    return {
      ok: false,
      endpoint: checked.baseUrl,
      latencyMs,
      message: `Connection refused at ${checked.baseUrl}. VoiceStudio listens on 127.0.0.1 only by default — enable Sharing & Remote Access in VoiceStudio (or start with --host 0.0.0.0 --port 3900) and allow TCP port 3900 through that machine's firewall.`,
    };
  }
  if (lastErrorCode === 'ENOTFOUND' || lastErrorCode === 'EAI_AGAIN') {
    return {
      ok: false,
      endpoint: checked.baseUrl,
      latencyMs,
      message: `Could not resolve hostname in ${checked.baseUrl}. Try using the computer's LAN IP address directly (for example http://192.168.1.50:3900) instead of a .local hostname.`,
    };
  }
  if (lastErrorCode === 'TimeoutError' || lastErrorCode === 'ETIMEDOUT' || lastErrorCode === 'EHOSTUNREACH') {
    return {
      ok: false,
      endpoint: checked.baseUrl,
      latencyMs,
      message: `Timed out connecting to ${checked.baseUrl}. Check that the VoiceStudio computer's firewall allows inbound TCP port 3900, verify the IP address, and ensure Bindery is running on your local network (not a remote cloud preview).`,
    };
  }

  return {
    ok: false,
    endpoint: checked.baseUrl,
    latencyMs,
    message: `Could not reach ${checked.baseUrl}${lastErrorCode ? ` (${lastErrorCode})` : ''}. Make sure VoiceStudio is listening on the LAN (0.0.0.0:3900) and reachable from Bindery.`,
  };
}
