// Shared contract between pipeline and web. Owner: advisor. Phase 2 (still contract version 1: only additions, and the cell
// format, which nothing used before).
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
  ferje?: boolean;                                            // the driving time includes a ferry
  /** Stormdag: hectares of 18–42° slope with trees at 300–900 m within 1.5 km, and their median height. null = none. */
  skog?: { ha: number; hoyde: number } | null;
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

export type GrunnKode = 'NYSNO' | 'LOSSNO' | 'KALDT_TORT' | 'GOD_SALE' | 'SOL' | 'LITE_VIND' | 'I_SKOGEN' | 'TINE_FRYSE'
  | 'VINDSKADE' | 'SKARE' | 'REGN' | 'MILDVAER' | 'TYNT_DEKKE' | 'LITE_LOSSNO' | 'DARLIG_SIKT' | 'STERK_KULDE' | 'SPRIK';
/**
 * tall: cm, m/s, °C or mm depending on kode. siden: "siden onsdag". vindFra: wind direction, as information, never a tip.
 * LOSSNO: tall = loose snow left now, siden = the day the latest snowfall began. NYSNO is only for the last 72 h and has no siden.
 * modus: a reason that belongs to that mode only (sun doesn't explain the chance). Missing = explains the chance, shown in every mode.
 */
export interface Grunn {
  kode: GrunnKode; retning: 'for' | 'mot'; tall?: number; siden?: Dato; vindFra?: Himmelretning; modus?: Exclude<Modus, 'pudder'>;
}

/** SAFETY rule 5, a sentence and not a level. Looks at NVE labels D and D+1. Unknown wind counts as strong wind. */
export type Vent = 'mye-nysno' | 'nysno-og-vind' | 'regn-pa-sno';

/** Use the first that applies, in this order. 4–5 (and 3 for steep) · warning not fetched · steep without a published 1–2 · … */
export type HvorforIkke = 'faregrad' | 'mangler-varsel' | 'bratt-uten-varsel' | 'stengt' | 'mangler-data';
export type Rangert = { rangert: true; faktor: 1 | 0.9 | 0.7 };
export type IkkeRangert = { rangert: false; hvorforIkke: HvorforIkke };

export interface StedDagFelles {
  dato: Dato; fare: Fare; vent: Vent | null;
  /**
   * Rule 5 at the height of `Sted.skog`, for Stormdag: it can rain on the snow in the forest and snow higher up. Given for every
   * place with enough forest for the mode, null = the rule doesn't apply there. Read `vent` and this only through ventFor().
   */
  ventSkog?: Vent | null;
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
 * modus null = not relevant this season, or missing data. 0 outside pudder = the day doesn't meet that mode's conditions: not in its list.
 */
export type StedDag = StedDagFelles & (
  | { sjanse: Sjanse; modus: Record<Modus, Tall>; rangering: Rangert | IkkeRangert }
  | { sjanse: null; modus: Record<Modus, null>; rangering: IkkeRangert }
);
/**
 * hoyde: the height the numbers are valid for.
 * besteDag: a day must stand out on the chance BEFORE the pull towards normal (the shown chance drifts towards normal, so a bad
 * place would always look best on day 8). Among those, near and sure days count more. null = no day stands out. Show it only when
 * rangeringNa() ranks that day.
 */
export interface StedPrognose { hoyde: number; dager: StedDag[]; besteDag?: Dato | null }
export interface Prognose { kjort: Tid; modell: string; dager: Dato[]; steder: Record<string, StedPrognose> }

// ───────────────────────── Snow profile: profil/<id>.json ─────────────────────────

export type Lag = 'nysno' | 'los' | 'vindpakket' | 'skare' | 'gammel';
/**
 * 6 days back, today, 8 ahead. lag from the ground up; null = missing data. spenn: likely total height, low and high.
 * The layers add up to `sale`. vindpakket and skare are drawn from what the model says was lost to wind or refroze: an ASSUMED
 * thickness, a picture of the model and not of a dug pit. The page says so.
 */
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

// ───────────────────────── Next 3–6 days: omrader.json ─────────────────────────

/** Medians over the places in the area (every place that isn't avvist and has data; at least 3, else the area is left out). */
export interface OmradeDag {
  dato: Dato; sjanse: Sjanse | null; nysno: Tall;             // nysno: cm in the 24 h after 06 UTC on dato
  vind: Tall; temp: Tall; regn: boolean | null;               // wind and temperature in ski hours. regn: rain on snow at half the places or more
  sprik: Sprik | null;
  /**
   * SAFETY rule 5, counted from the places' own `vent` and never worked out from the medians above: set when at least a quarter of the
   * places have one, whichever it is. The most common one; on a tie regn-pa-sno, then nysno-og-vind, then mye-nysno.
   */
  vent: Vent | null;
}
/**
 * retning is judged on the chance before the pull towards normal. besteDag: the same rule as StedPrognose.besteDag, but only among today
 * and the six days after it, which are the days the section shows weather for. null = can't say.
 */
export interface Omrade {
  region: number; navn: string; antall: number; dager: OmradeDag[];   // region: Varsom id, SVERIGE = Sweden
  retning: 'bedre' | 'likt' | 'verre' | null; besteDag: Dato | null;
}
export interface OmraderFil { kjort: Tid; omrader: Omrade[] }

// ───────────────────────── Terrain scan: celler.json + celler/<dato>.bin + static celler-index.<versjon>.bin ─────────────

/** "Region" of the cells in Sweden, which has no Varsom region. Their danger is always `utenfor-norge`. */
export const SVERIGE = 9001;
/**
 * celler/<dato>.bin, one file per day so the phone only loads the day it shows. 2·antall bytes, N = antall:
 *   byte 0…N−1    chance: the low 7 bits are 0–95, or 127 = missing data (96–126 are errors: read as missing).
 *                 Bit 7 (128) = SAFETY rule 5 applies in the cell that day, also when the chance is missing.
 *   byte N…2N−1   strongest reasons: low 4 bits = number in CELLE_FOR, high 4 bits = number in CELLE_MOT. 0 = none.
 * celler-index: little-endian, arrays one after another, 9·N bytes:
 *   gts Uint32[N] ascending · hoyde Uint16[N] (m, median of the skiable slopes) · region Uint16[N] (Varsom id or SVERIGE, plus
 *   VILLREIN when the cell touches a wild reindeer area: SAFETY rule 9) · retn Uint8[N] (bit i = at least 15 % of the skiable slopes face RETNINGER[i])
 * Cell centre in EPSG:25833: x = (gts % 1195)·1000 − 74500, y = 7999500 − floor(gts / 1195)·1000.
 * The web refuses to draw if versjon or a length doesn't match.
 */
export const VILLREIN = 0x8000;
export const CELLE_MANGLER = 127;
export const CELLE_VENT = 128;
export const CELLE_FOR: readonly (GrunnKode | null)[] = [null, 'NYSNO', 'LOSSNO', 'KALDT_TORT', 'GOD_SALE'];
export const CELLE_MOT: readonly (GrunnKode | null)[] =
  [null, 'VINDSKADE', 'REGN', 'MILDVAER', 'SKARE', 'TYNT_DEKKE', 'LITE_LOSSNO', 'SPRIK'];
/**
 * hentet: when NVE's data for the cells was last fetched live, for the whole set. It may be older than the run.
 * No celler.json = no terrain scan now. Another kjort than meta.json = mixed runs: don't draw.
 */
export interface CellerMeta { kjort: Tid; hentet: Tid; versjon: string; antall: number; dager: Dato[] }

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
  /**
   * Archived forecasts per lead time, judged on the `sjanse` people saw, whatever model made it.
   * andelRett: % of n ratings where (sjanse ≥ 50) equals (rated Bra or better). null below 50 ratings.
   * losSnoAvvikCm: mean absolute difference from day 0 in the archive file of the day itself, over losSnoDager days. null below 7
   * days: 130 places on one day are one piece of weather, not 130 tests.
   */
  varsler: { dagerFrem: number; n: number; andelRett: Tall; losSnoAvvikCm: Tall; losSnoDager: number }[];
  /** The ten newest clear misses: sagt ≥ 65 and fore ≤ 2, or sagt ≤ 35 and fore ≥ 4. sted: place name, or the region's for a cell. */
  bom: { dato: Dato; varsletDato: Dato; sted: string; sagt: Sjanse; fore: 1 | 2 | 3 | 4 | 5; forklaring: Tekst | null; lenke: string }[];
  /** The web picks claims by id, never "all that aren't proven". 'ikke-testet': nobody has measured it yet. */
  pastander: { id: string; dom: 'bevist' | 'lovende' | 'ikke-stottet' | 'ikke-testet'; tekst: Tekst }[];
}

/** arkiv/<YYYY>/<dato>.json on branch `arkiv`, once a day from Phase 1. Arrays follow `dager`. Not read by the web. */
export interface ArkivDag {
  kontrakt: number; kjort: Tid; modell: string; dager: Dato[];
  /**
   * What ECMWF lacked in the run that wrote the file. 'vind:<dato>': no daily wind for that label (one of the seven up to
   * today). 'krav': at least one required field. [] = nothing lacked. Not there = the file is older than this field.
   */
  mangler?: string[];
  steder: Record<string, {
    hoyde: number; score: Tall[]; sjanse: Tall[]; losSno: Tall[]; nysno24: Tall[]; sale: Tall[]; temp: Tall[]; vind: Tall[];
    sprik: (Sprik | null)[]; niva: (Faregrad | null)[]; rangert: boolean[];
    // From Phase 2, so the unproven modes can be tested later. Older files don't have them.
    sky?: Tall[]; vindTopp?: Tall[]; blatur?: Tall[]; stormdag?: Tall[]; varfore?: Tall[];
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

/** SAFETY rule 5 for the mode being shown. Stormdag sends people to the forest, so the forest's own answer counts there too. */
export const ventFor = (dag: Pick<StedDagFelles, 'vent' | 'ventSkog'>, modus: Modus): Vent | null =>
  dag.vent ?? (modus === 'stormdag' ? dag.ventSkog ?? null : null);

/** Sort key for the list, and the only way to sort it. varsom = trinn(alder(meta, 'varsom', now)). null = not in the list. Never show it. */
export function rangverdi(type: StedType, dag: StedDag, modus: Modus, varsom: Ferskhet): number | null {
  const verdi = dag.modus[modus], r = rangeringNa(type, dag, varsom);
  if (modus !== 'pudder' && verdi === 0) return null;         // the day doesn't meet the mode's conditions
  return r.rangert && verdi !== null ? verdi * r.faktor : null;
}

// ───────────────────────── What the terrain scan may draw ─────────────────────────
// SAFETY rule 4 for the map. The table is about places; a blue slope must not say more than the list does.

/** Freshness of the terrain colours: the worst of the ranking's sources and the cells' own fetch. gammel = yellow notice on the map too. */
export function ferskhetCeller(meta: Meta, celler: CellerMeta, na: Date): Ferskhet {
  const timer = (na.getTime() - Date.parse(celler.hentet)) / 3_600_000;
  const begge = [ferskhet(meta, na), trinn(timer >= -1 ? Math.max(0, timer) : null)];
  return begge.includes('skjul') ? 'skjul' : begge.includes('gammel') ? 'gammel' : 'fersk';
}
export const celleRegion = (region: number): number => region & ~VILLREIN;
export const celleVillrein = (region: number): boolean => (region & VILLREIN) !== 0;

/** The chance in a cell byte, or null for missing data. */
export function celleSjanse(byte: number): Sjanse | null {
  const s = byte & 127;
  return s <= 95 ? s : null;
}
export const celleVent = (byte: number): boolean => (byte & CELLE_VENT) !== 0;

/**
 * farge   the snow colour
 * dempet  the snow colour broken up by a pattern: official level 3, or rule 5 (vent) in the cell
 * ingen   no snow colour: level 4–5, warning not fetched, unknown region, missing chance, or data that is too old
 * alt: from ferskhetCeller(). Steep and gentle slopes lie in the same cell, so the
 * official level always stands on the map beside the colours, and first in the panel for a tapped slope.
 */
export type CelleVisning = 'farge' | 'dempet' | 'ingen';
export function celleVisning(byte: number, fare: Fare | null, alt: Ferskhet): CelleVisning {
  if (alt === 'skjul' || fare === null || fare.status === 'mangler' || celleSjanse(byte) === null) return 'ingen';
  if (fare.niva !== null && fare.niva >= 4) return 'ingen';
  return fare.niva === 3 || celleVent(byte) ? 'dempet' : 'farge';
}

/** Paths below /snoboms/data/. */
export const FILER = {
  meta: 'meta.json', steder: 'steder.json', prognose: 'prognose.json', varsom: 'varsom.json', obs: 'obs.json',
  treff: 'treff.json', omrader: 'omrader.json', celler: 'celler.json',
  celleDag: (dato: Dato) => `celler/${dato}.bin`, profil: (id: string) => `profil/${id}.json`,
} as const;
