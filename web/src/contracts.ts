// Shared contract between pipeline and web. Owner: advisor. Final for Phase 0 (contract version 1).
// JSON Schema is generated from this file (`npm run schema`). Pipeline output and fixtures are validated against it.
//
// READ THIS FIRST
// - null = we don't have it ("mangler data"). Never 0, never a default, never a guess. The interface says so in words.
// - `dato` is the SKI DAY, "YYYY-MM-DD", Oslo date. "Today" is found by comparing with the Oslo date now, NEVER as index 0.
// - Timestamps are ISO 8601 in UTC, ending in Z. Varsom sends Oslo local time without zone: convert it.
// - Units: heights m, snow cm (Regobs sends metres), wind m/s, temperature °C, cloud and chance whole %.
// - NVE label D is the 24 h ending 06 UTC on D. So the snow on the ground when you ski on D is label D,
//   and snow that falls while you ski on D is label D+1.
// - No field or code may be called "sikker", "trygg" or similar. Confidence is about weather forecasts and is called `Sprik`.

export const KONTRAKT = 1;

/** @asType integer @minimum 0 @maximum 95 */
export type Sjanse = number;
/** @pattern ^\d{4}-\d{2}-\d{2}$ */
export type Dato = string;
/** @pattern ^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$ */
export type Tid = string;
export type Tall = number | null;
/** en = null: show the Norwegian text and say that it is Norwegian. Official warnings are never translated by us. */
export interface Tekst { nb: string; en: string | null }

export type Modus = 'pudder' | 'blatur' | 'stormdag' | 'varfore';
export type StedType = 'tur' | 'heis' | 'bratt';
export type Himmelretning = 'N' | 'NØ' | 'Ø' | 'SØ' | 'S' | 'SV' | 'V' | 'NV';
/** Clockwise from north: the order of Varsom's ValidExpositions, and of every per-direction array. */
export const RETNINGER: readonly Himmelretning[] = ['N', 'NØ', 'Ø', 'SØ', 'S', 'SV', 'V', 'NV'];

// ───────────────────────── Places: steder.json (static) ─────────────────────────
// Two source files, one owner each, joined on `id` by the pipeline. Only status 'godkjent' is published.

export interface Kilde { hva: 'navn' | 'vinterski' | 'type' | 'parkering' | 'restriksjon' | 'hoyde' | 'kjoretid'; url: string }
/** Yearly closed period as "MM-DD" (calving, winter-closed area). Inside it the place is not ranked. */
export interface Stengt { fra: string; til: string; grunn: Tekst; url: string }

/** data-static/steder.json. Owner: topper. */
export interface StedFakta {
  id: string; navn: string; type: StedType; omrade: string; land: 'NO' | 'SE';
  lat: number; lon: number;                                   // from the name register, WGS84
  status: 'godkjent' | 'sjekkes' | 'avvist'; merknad?: string; // merknad: why it is doubtful or rejected
  parkering: { lat: number; lon: number; tekst: Tekst } | null;
  omtale: Tekst | null;                                       // 2–3 factual sentences, no line descriptions
  anlegg: string | null;                                      // resort link for type 'heis'
  vinterstengt: Tekst | null;                                 // closed road, in words
  hensyn: { tekst: Tekst; url: string }[];                    // reindeer, national park, private land
  stengt: Stengt[];
  kilder: Kilde[]; kontrollert: Dato | null;                  // godkjent needs ≥ 2 'vinterski' from different sites
}
/** data-static/steder-terreng.json. Owner: terreng. */
export interface StedTerreng {
  id: string; topp: number; skiHoyde: [number, number];
  heng: Partial<Record<Himmelretning, number>>;               // hectares of skiable slope FACING each direction
  kjoretid: Tall;                                             // hours from Trondheim to the parking, null = not computed
  varsomRegion: number | null;                                // null only in Sweden
}
export type Sted = StedFakta & StedTerreng;

// ───────────────────────── Official danger ─────────────────────────

export type Faregrad = 1 | 2 | 3 | 4 | 5;
/**
 * varslet        issued warning with a level
 * tendens        Varsom's shortened preview (IsTendency). Shown as "Tendens". NOT a published level for ranking
 * ikke-vurdert   DangerLevel 0, B-region without a warning, or a day beyond the published warnings
 * utenfor-norge  Sweden: "sjekk lavinprognoser.se"
 * mangler        we could not fetch or read the warning for today or tomorrow. Never the same as ikke-vurdert,
 *                and never ranked. Later days are ikke-vurdert as usual
 */
export type Fare =
  | { status: 'varslet' | 'tendens'; niva: Faregrad; region: number; publisert: Tid; lenke: string }
  | { status: 'ikke-vurdert' | 'mangler'; niva: null; region: number; publisert: null; lenke: string }
  | { status: 'utenfor-norge'; niva: null; region: null; publisert: null; lenke: string };

export type Hoydeband =
  | { type: 'over'; fra: number } | { type: 'under'; til: number }
  | { type: 'mellom'; fra: number; til: number } | { type: 'over-og-under'; over: number; under: number };

/** Texts exactly as published (AvalancheProblems[]). null = not given. */
export interface VarsomProblem {
  type: string; arsak: string | null; sannsynlighet: string | null; utloser: string | null;
  storrelse: string | null; utbredelse: string | null;
  himmelretninger: Himmelretning[] | null;                    // null = not given, never "none"
  hoyde: Hoydeband | null;                                    // unknown fill code = null
}
export interface VarsomTekst {
  nivaNavn: string | null; hovedbudskap: string; nodvarsel: string | null; rad: string[]; problemer: VarsomProblem[];
}
export interface VarsomDag {
  dato: Dato; fare: Fare; varselId: number | null; nesteVarsel: Tid | null;
  nb: VarsomTekst | null; en: VarsomTekst | null;             // null when there is no warning text for the day
}
/** varsom.json: every region that has a place or a cell, every day in Prognose.dager. */
export interface VarsomFil {
  kjort: Tid; kreditering: string;
  regioner: { id: number; navn: string; type: 'A' | 'B'; hentet: Tid | null; dager: VarsomDag[] }[];
}

// ───────────────────────── Forecast: prognose.json ─────────────────────────

/** How much the weather forecasts disagree. Shown as "Værprognosene: enige / spriker litt / spriker mye". */
export type Sprik = 'enig' | 'litt' | 'mye';

export type GrunnKode = 'NYSNO' | 'KALDT_TORT' | 'GOD_SALE' | 'SOL' | 'LITE_VIND' | 'I_SKOGEN' | 'TINE_FRYSE'
  | 'VINDSKADE' | 'SKARE' | 'REGN' | 'MILDVAER' | 'TYNT_DEKKE' | 'LITE_LOSSNO' | 'DARLIG_SIKT' | 'STERK_KULDE' | 'SPRIK';
/** tall: cm, m/s, °C or mm depending on kode. siden: "siden onsdag". vindFra: wind direction, as information, never a tip. */
export interface Grunn { kode: GrunnKode; retning: 'for' | 'mot'; tall?: number; siden?: Dato; vindFra?: Himmelretning }

/** SAFETY rule 5, a sentence and not a level. Looks at NVE labels D and D+1. Unknown wind counts as strong wind. */
export type Vent = 'mye-nysno' | 'nysno-og-vind' | 'regn-pa-sno';

/** Use the first that applies, in this order. 4–5 (and 3 for steep) · warning not fetched · steep without a published 1–2 · … */
export type HvorforIkke = 'faregrad' | 'mangler-varsel' | 'bratt-uten-varsel' | 'stengt' | 'mangler-data';
export type Rangert = { rangert: true; faktor: 1 | 0.9 | 0.7 };
export type IkkeRangert = { rangert: false; hvorforIkke: HvorforIkke };

export interface StedDagFelles {
  dato: Dato; fare: Fare; vent: Vent | null;
  // State at 06 UTC on dato, at `StedPrognose.hoyde`
  losSno: Tall; sale: Tall;
  nysno24: Tall; nysno72: Tall;                               // snow in the 24/72 h ending 06 UTC on dato
  nysnoDag: Tall;                                             // snow in the 24 h after 06 UTC on dato
  // Weather in ski hours, 10–15 Oslo time. Wind is the real wind at that height, never the model's scaled wind
  temp: Tall; vind: Tall; vindFra: Tall; sky: Tall;           // vindFra: degrees the wind comes FROM
  sprik: Sprik | null;
  grunner: Grunn[];                                           // strongest first; at least one 'mot' if there is one
}
/**
 * sjanse is the one number we show, the same everywhere: calibrated, then pulled towards normal as lead time and spread grow.
 * Danger never changes it; danger changes `faktor`. The web reads `rangering` only through rangeringNa() and rangverdi().
 * modus holds sort values 0–100. Only pudder is a chance (= sjanse). The others are never shown as a percentage.
 * modus null = not relevant this season, or missing data.
 */
export type StedDag = StedDagFelles & (
  | { sjanse: Sjanse; modus: Record<Modus, Tall>; rangering: Rangert | IkkeRangert }
  | { sjanse: null; modus: Record<Modus, null>; rangering: IkkeRangert }
);
export interface StedPrognose { hoyde: number; dager: StedDag[] }   // hoyde: the height the numbers are valid for
export interface Prognose { kjort: Tid; modell: string; dager: Dato[]; steder: Record<string, StedPrognose> }

// ───────────────────────── Snow profile: profil/<id>.json ─────────────────────────

export type Lag = 'nysno' | 'los' | 'vindpakket' | 'skare' | 'gammel';
/** 6 days back, today, 8 ahead. lag from the ground up; null = missing data. spenn: likely total height, low and high. */
export interface ProfilDag { dato: Dato; prognose: boolean; lag: { type: Lag; cm: number }[] | null; spenn: [number, number] | null }
export interface Profil { id: string; kjort: Tid; dager: ProfilDag[] }

// ───────────────────────── Observations: obs.json ─────────────────────────

/** Regobs, last 5 days. No names, no free text, no photos. fore: 1 Dårlig … 5 Perfekt (SkiConditionsTID / 10). */
export interface Observasjon {
  id: number; tid: Tid; lat: number; lon: number; hoyde: Tall; region: number | null;
  fore: 1 | 2 | 3 | 4 | 5 | null; overflate: string | null; nysno24: Tall; snodybde: Tall; lenke: string;
  naer: { sted: string; km: number }[];                       // places within 10 km, nearest first
}
export interface ObsFil { kjort: Tid; observasjoner: Observasjon[] }

// ───────────────────────── Terrain scan: celler.json + celler.bin + static celler-index.<versjon>.bin ─────────────

/** One byte in celler.bin: chance 0–95, or 255 = missing data. 96–254 are errors: draw as missing. */
export const CELLE_MANGLER = 255;
/**
 * celler.bin: Uint8, day by day (dager), inside a day in index order. Length = antall × dager.length.
 * celler-index: little-endian, arrays one after another, N = antall:
 *   gts Uint32[N] ascending · hoyde Uint16[N] (m) · region Uint16[N] (Varsom id, 9001 = Sweden) · heng Uint8[8·N] (% per RETNINGER)
 * Cell centre in EPSG:25833: x = (gts % 1195)·1000 − 74500, y = 7999500 − floor(gts / 1195)·1000.
 * The web refuses to draw if versjon or a length doesn't match.
 */
export interface CellerMeta { kjort: Tid; versjon: string; antall: number; dager: Dato[] }

// ───────────────────────── "Treffer vi?": treff.json ─────────────────────────

/** null = "for lite data". Never a number from a small group. */
export interface Kalibrering { fra: number; til: number; n: number; sagt: number; faktisk: Tall }
export interface Bakprove {                                    // model fitted on one winter, tested on another
  tilpasset: string; testet: string; n: number;
  rangkorrelasjon: number; rangkorrelasjonNysno72: number; brier: number; brierKlima: number; kalibrering: Kalibrering[];
}
export interface Treff {
  oppdatert: Tid; modell: string; bakprove: Bakprove[];
  regioner: { navn: string; n: number; rangkorrelasjon: Tall }[];
  /** Archived forecasts per lead time. andelRett: share where (sjanse ≥ 50) equals (rated Bra or better). */
  varsler: { dagerFrem: number; n: number; andelRett: Tall; losSnoAvvikCm: Tall }[];
  bom: { dato: Dato; varsletDato: Dato; sted: string; sagt: Sjanse; fore: 1 | 2 | 3 | 4 | 5; forklaring: Tekst | null; lenke: string }[];
  pastander: { id: string; dom: 'bevist' | 'lovende' | 'ikke-stottet'; tekst: Tekst }[];
}

/** arkiv/<YYYY>/<dato>.json on branch `arkiv`, once a day from Phase 1. Arrays follow `dager`. Not read by the web. */
export interface ArkivDag {
  kontrakt: number; kjort: Tid; modell: string; dager: Dato[];
  steder: Record<string, {
    hoyde: number; score: Tall[]; sjanse: Tall[]; losSno: Tall[]; nysno24: Tall[]; sale: Tall[]; temp: Tall[]; vind: Tall[];
    sprik: (Sprik | null)[]; niva: (Faregrad | null)[]; rangert: boolean[];
  }>;
}

// ───────────────────────── Status and staleness: meta.json ─────────────────────────

export type KildeId = 'nve-gts' | 'ecmwf' | 'met' | 'varsom' | 'regobs';
/**
 * hentet: last LIVE fetch that returned valid, up-to-date content for the data now in use. Cached data keeps its old stamp,
 *         however new the run is. varsom: the oldest region that is not 'mangler'. null = never.
 * utgitt: the source's own issue time (ECMWF run, newest warning). null if the source doesn't say (NVE's grid). For display.
 * There is no age field: the browser computes age, because a stored age freezes.
 */
export interface KildeStatus { id: KildeId; ok: boolean; hentet: Tid | null; utgitt: Tid | null; feil: string | null }
/** kjort is the same in every file of one run. Different kjort = mixed runs: load again before showing anything. */
export interface Meta { kontrakt: number; kjort: Tid; modell: string; kilder: KildeStatus[]; fixture?: true }

export const GAMMEL_TIMER = 12;                               // SAFETY rule 6: yellow notice with the time
export const SKJUL_TIMER = 30;                                // SAFETY rule 6: ranking hidden, last values greyed out
/** The sources the ranking stands on. An outage in met or regobs is reported but never hides the ranking. */
export const BAERENDE: readonly KildeId[] = ['nve-gts', 'ecmwf', 'varsom'];

export type Ferskhet = 'fersk' | 'gammel' | 'skjul';
/** Age in hours, or null when it is unknown (never fetched, unreadable, or more than 1 h in the future). */
export function alder(meta: Meta, id: KildeId, na: Date): number | null {
  const hentet = meta.kilder.find((k) => k.id === id)?.hentet;
  const timer = hentet ? (na.getTime() - Date.parse(hentet)) / 3_600_000 : NaN;
  return timer >= -1 ? Math.max(0, timer) : null;
}
/** Unknown age counts as too old. Run it again every minute and when the page becomes visible. */
export function trinn(timer: number | null): Ferskhet {
  if (timer === null || timer > SKJUL_TIMER) return 'skjul';
  return timer > GAMMEL_TIMER ? 'gammel' : 'fersk';
}
/** Freshness of the whole ranking = the worst of the sources it stands on. */
export function ferskhet(meta: Meta, na: Date): Ferskhet {
  const alle = BAERENDE.map((id) => trinn(alder(meta, id, na)));
  return alle.includes('skjul') ? 'skjul' : alle.includes('gammel') ? 'gammel' : 'fersk';
}
/** An old warning may push a place down or out, never lift it: level 1–2 then counts as not assessed. */
export function rangeringNa(type: StedType, dag: StedDag, varsom: Ferskhet): Rangert | IkkeRangert {
  if (varsom === 'fersk' || !dag.rangering.rangert) return dag.rangering;
  if (type === 'bratt') return { rangert: false, hvorforIkke: 'bratt-uten-varsel' };
  return { rangert: true, faktor: dag.rangering.faktor === 0.7 ? 0.7 : 0.9 };
}

/** Sort key for the list, and the only way to sort it. varsom = trinn(alder(meta, 'varsom', now)). null = not in the list. Never show it. */
export function rangverdi(type: StedType, dag: StedDag, modus: Modus, varsom: Ferskhet): number | null {
  const verdi = dag.modus[modus], r = rangeringNa(type, dag, varsom);
  return r.rangert && verdi !== null ? verdi * r.faktor : null;
}

/** Paths below /snoboms/data/. */
export const FILER = {
  meta: 'meta.json', steder: 'steder.json', prognose: 'prognose.json', varsom: 'varsom.json', obs: 'obs.json',
  treff: 'treff.json', celler: 'celler.json', cellerBin: 'celler.bin', profil: (id: string) => `profil/${id}.json`,
} as const;
