import { tool } from 'ai';
import { z } from 'zod';

/** Latest daily build of the feed, all five lists in one Senzing JSON Lines file. */
export const DEFAULT_FEED_URL =
  'https://github.com/Mattbusel/us-restricted-parties/releases/latest/download/all.jsonl';
/** Build metadata for the same release: build time, record counts, source documents. */
export const DEFAULT_MANIFEST_URL =
  'https://github.com/Mattbusel/us-restricted-parties/releases/latest/download/manifest.json';

export const LIST_CODES = [
  'us_dod_1260h',
  'us_far_889',
  'us_fcc_covered',
  'us_dhs_uflpa',
  'us_biosecure',
] as const;
export type ListCode = (typeof LIST_CODES)[number];

export type MatchType = 'exact' | 'contains_listed_name' | 'partial';

export interface RestrictedPartyMatch {
  /** `exact`: same name once legal suffixes and punctuation are dropped.
   * `contains_listed_name`: every word of a listed name appears in the queried name.
   * `partial`: every word of the queried name appears in a listed name. */
  matchType: MatchType;
  /** The listed name or alias that matched. */
  matchedName: string;
  /** `PRIMARY` or `ALIAS`. */
  nameType: string;
  /** The entity's primary listed name. */
  primaryName: string;
  list: string;
  listCode: ListCode;
  listedOn: string | null;
  sourceUrl: string | null;
  sourceDoc: string | null;
  /** Listed parent, for subsidiaries named in a 1260H designation. */
  parentName: string | null;
  /** The listing also covers unnamed subsidiaries or affiliates: screen by ownership, not only by name. */
  includesAffiliates: boolean;
  recordId: string;
}

export interface RestrictedPartyResult {
  query: string;
  matches: RestrictedPartyMatch[];
  /** Matches left out because of `maxMatchesPerName`. */
  truncated: number;
}

export interface RestrictedPartyScreenOutput {
  feed: {
    url: string;
    builtAt: string | null;
    records: number;
    license: string;
  };
  results: RestrictedPartyResult[];
  notes: string[];
}

export interface RestrictedPartyScreenOptions {
  /** Senzing JSON Lines feed to load. Defaults to the latest daily release. */
  feedUrl?: string;
  /** Manifest with the build time. Set to `null` to skip fetching it. */
  manifestUrl?: string | null;
  /** How long a loaded feed is reused, in milliseconds. Default 6 hours. */
  cacheTtlMs?: number;
  /** Only screen against these lists, whatever the model asks for. */
  lists?: readonly ListCode[];
  /** Custom fetch, for proxies or tests. */
  fetch?: typeof globalThis.fetch;
}

interface FeedRecord {
  DATA_SOURCE: string;
  RECORD_ID: string;
  NAME_ORG: string;
  NAMES?: { NAME_TYPE: string; NAME_ORG: string }[];
  LIST_NAME: string;
  LISTED_ON?: string;
  SOURCE_URL?: string;
  SOURCE_DOC?: string;
  PARENT_NAME?: string;
  INCLUDES_AFFILIATES?: boolean;
}

interface IndexedName {
  name: string;
  nameType: string;
  key: string;
  tokens: Set<string>;
  record: FeedRecord;
}

interface LoadedFeed {
  url: string;
  builtAt: string | null;
  records: number;
  names: IndexedName[];
  loadedAt: number;
}

// Legal-form words dropped before comparing names.
const LEGAL = new Set([
  'co', 'company', 'companies', 'ltd', 'limited', 'inc', 'incorporated', 'corp', 'corporation',
  'llc', 'plc', 'lp', 'llp', 'sa', 'ag', 'gmbh', 'bv', 'nv', 'jsc', 'pte', 'the', 'and', 'of',
]);

// Words too common in listed names to count as a match on their own.
const GENERIC = new Set([
  'china', 'chinese', 'group', 'holding', 'holdings', 'technology', 'technologies', 'tech',
  'international', 'industry', 'industries', 'industrial', 'science', 'sciences', 'scientific',
  'research', 'institute', 'development', 'electronic', 'electronics', 'communication',
  'communications', 'equipment', 'investment', 'trading', 'import', 'export', 'manufacturing',
  'materials', 'material', 'new', 'energy', 'power', 'products', 'product', 'digital', 'network',
  'networks', 'systems', 'system', 'engineering', 'heavy', 'machinery', 'aviation', 'aerospace',
  'national', 'state', 'general', 'academy', 'university', 'bureau', 'subsidiary', 'subsidiaries',
  'textile', 'textiles', 'garment', 'garments', 'apparel', 'cotton', 'agricultural', 'food',
  'foods', 'shipbuilding', 'semiconductor', 'semiconductors', 'xinjiang',
  'beijing', 'shanghai', 'shenzhen', 'guangzhou', 'hangzhou', 'wuhan', 'nanjing', 'tianjin',
  'chengdu', 'xian', 'hefei', 'suzhou', 'hong', 'kong', 'usa', 'america', 'us', 'llc', 'branch',
]);

export function normalizeName(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(t => t && !LEGAL.has(t));
}

function distinctive(tokens: Iterable<string>): boolean {
  for (const t of tokens) {
    if (t.length >= 3 && !GENERIC.has(t) && !/^\d+$/.test(t)) return true;
  }
  return false;
}

function isSubset(a: Set<string>, b: Set<string>): boolean {
  for (const t of a) if (!b.has(t)) return false;
  return true;
}

function listCodeOf(record: FeedRecord): ListCode {
  return record.DATA_SOURCE.toLowerCase() as ListCode;
}

export function parseFeed(text: string): FeedRecord[] {
  const out: FeedRecord[] = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    const r = JSON.parse(s) as FeedRecord;
    if (r && typeof r.NAME_ORG === 'string' && typeof r.DATA_SOURCE === 'string') out.push(r);
  }
  return out;
}

export function indexFeed(records: FeedRecord[]): IndexedName[] {
  const names: IndexedName[] = [];
  for (const record of records) {
    const seen = new Set<string>();
    const all = record.NAMES?.length
      ? record.NAMES
      : [{ NAME_TYPE: 'PRIMARY', NAME_ORG: record.NAME_ORG }];
    for (const n of all) {
      const tokens = normalizeName(n.NAME_ORG);
      const key = tokens.join(' ');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push({ name: n.NAME_ORG, nameType: n.NAME_TYPE, key, tokens: new Set(tokens), record });
    }
  }
  return names;
}

const RANK: Record<MatchType, number> = { exact: 0, contains_listed_name: 1, partial: 2 };

/** Screens one name against an indexed feed. Exported for use outside the AI SDK tool. */
export function screenName(
  query: string,
  names: IndexedName[],
  lists?: readonly ListCode[],
): RestrictedPartyMatch[] {
  const qTokens = normalizeName(query);
  const qKey = qTokens.join(' ');
  const qSet = new Set(qTokens);
  if (!qKey) return [];
  const best = new Map<string, RestrictedPartyMatch>();
  for (const n of names) {
    const code = listCodeOf(n.record);
    if (lists && !lists.includes(code)) continue;
    let type: MatchType | null = null;
    if (n.key === qKey) {
      type = 'exact';
    } else if (isSubset(n.tokens, qSet) && distinctive(n.tokens)) {
      type = 'contains_listed_name';
    } else if (isSubset(qSet, n.tokens) && distinctive(qSet)) {
      type = 'partial';
    }
    if (!type) continue;
    const id = `${code}:${n.record.RECORD_ID}`;
    const prev = best.get(id);
    if (prev && RANK[prev.matchType] <= RANK[type]) continue;
    best.set(id, {
      matchType: type,
      matchedName: n.name,
      nameType: n.nameType,
      primaryName: n.record.NAME_ORG,
      list: n.record.LIST_NAME,
      listCode: code,
      listedOn: n.record.LISTED_ON ?? null,
      sourceUrl: n.record.SOURCE_URL ?? null,
      sourceDoc: n.record.SOURCE_DOC ?? null,
      parentName: n.record.PARENT_NAME ?? null,
      includesAffiliates: n.record.INCLUDES_AFFILIATES === true,
      recordId: n.record.RECORD_ID,
    });
  }
  return [...best.values()].sort(
    (a, b) => RANK[a.matchType] - RANK[b.matchType] || a.primaryName.localeCompare(b.primaryName),
  );
}

const NOTES = [
  'Name matching only. A match is a lead for a person to review, not a legal determination, and no match does not clear a party.',
  'These five lists are not in the trade.gov Consolidated Screening List (OFAC SDN, BIS Entity List and others). Screen against that list as well.',
  'Entries with includesAffiliates: true also cover unnamed subsidiaries and affiliates, so check ownership, not only the name.',
];

/**
 * An AI SDK tool that screens company names against five US restricted-party lists that are not
 * in the Consolidated Screening List: DoD Section 1260H Chinese military companies, FAR 52.204-25
 * (Section 889), the FCC Covered List, the DHS UFLPA Entity List and the interim BIOSECURE list.
 *
 * Data: the daily `us-restricted-parties` feed (CC BY 4.0, "US Restricted Parties feed by
 * Tensorust LLC"), fetched on first use and cached in memory. No API key.
 */
export function restrictedPartyScreen(options: RestrictedPartyScreenOptions = {}) {
  const feedUrl = options.feedUrl ?? DEFAULT_FEED_URL;
  const manifestUrl =
    options.manifestUrl === undefined
      ? options.feedUrl
        ? null
        : DEFAULT_MANIFEST_URL
      : options.manifestUrl;
  const ttl = options.cacheTtlMs ?? 6 * 60 * 60 * 1000;
  const doFetch = options.fetch ?? globalThis.fetch;
  let cached: Promise<LoadedFeed> | null = null;

  async function load(): Promise<LoadedFeed> {
    const res = await doFetch(feedUrl);
    if (!res.ok) throw new Error(`restricted party feed: HTTP ${res.status} from ${feedUrl}`);
    const records = parseFeed(await res.text());
    let builtAt: string | null = null;
    if (manifestUrl) {
      try {
        const m = await doFetch(manifestUrl);
        if (m.ok) builtAt = ((await m.json()) as { built_at?: string }).built_at ?? null;
      } catch {
        // the build time is informational; screening works without it
      }
    }
    return { url: feedUrl, builtAt, records: records.length, names: indexFeed(records), loadedAt: Date.now() };
  }

  async function feed(): Promise<LoadedFeed> {
    if (cached) {
      try {
        const f = await cached;
        if (Date.now() - f.loadedAt < ttl) return f;
      } catch {
        // retry below
      }
    }
    cached = load();
    return cached;
  }

  return tool({
    description:
      'Screen company or organization names against five US government restricted-party lists that are NOT in the trade.gov Consolidated Screening List: DoD Section 1260H Chinese military companies (with named subsidiaries), Section 889 / FAR 52.204-25 covered telecom companies, the FCC Covered List, the DHS UFLPA Entity List (forced labor), and the interim BIOSECURE biotechnology list. Returns each match with the list, listing date and the official source document. Name matching only: report matches as leads to review, never as a legal conclusion.',
    inputSchema: z.object({
      names: z
        .array(z.string().min(1).max(300))
        .min(1)
        .max(25)
        .describe('Company or organization names to screen, as written in the source document.'),
      lists: z
        .array(z.enum(LIST_CODES))
        .optional()
        .describe('Only screen against these lists. Omit to screen against all five.'),
      maxMatchesPerName: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .describe('Most matches to return per name, best first. Default 10.'),
    }),
    execute: async ({ names, lists, maxMatchesPerName }): Promise<RestrictedPartyScreenOutput> => {
      const f = await feed();
      const allowed = options.lists
        ? (lists ?? LIST_CODES).filter(c => options.lists!.includes(c))
        : lists;
      const max = maxMatchesPerName ?? 10;
      return {
        feed: {
          url: f.url,
          builtAt: f.builtAt,
          records: f.records,
          license: 'CC BY 4.0. Credit: "US Restricted Parties feed by Tensorust LLC".',
        },
        results: names.map(query => {
          const matches = screenName(query, f.names, allowed);
          return { query, matches: matches.slice(0, max), truncated: Math.max(0, matches.length - max) };
        }),
        notes: NOTES,
      };
    },
  });
}
