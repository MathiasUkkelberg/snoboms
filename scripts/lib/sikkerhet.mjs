// docs/SAFETY.md, checked on published data files. Own copy of the ranking table, written from spec phase-0 §10.
// It imports nothing from pipeline/ on purpose: the pipeline implements the rules, this judges its output.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { strenger } from './lenker.mjs';
import { forbudteOrd, navneunntak, utenStedsnavn } from './ord.ts';

const NEI = (hvorforIkke) => ({ rangert: false, hvorforIkke });
const JA = (faktor) => ({ rangert: true, faktor });

/** [tours and lift-served, steep lines] per official status and level. */
const TABELL = {
  'varslet 1': [JA(1), JA(1)],
  'varslet 2': [JA(1), JA(1)],
  'varslet 3': [JA(0.7), NEI('faregrad')],
  'varslet 4': [NEI('faregrad'), NEI('faregrad')],
  'varslet 5': [NEI('faregrad'), NEI('faregrad')],
  'tendens 1': [JA(0.9), NEI('bratt-uten-varsel')],
  'tendens 2': [JA(0.9), NEI('bratt-uten-varsel')],
  'tendens 3': [JA(0.7), NEI('faregrad')],
  'tendens 4': [NEI('faregrad'), NEI('faregrad')],
  'tendens 5': [NEI('faregrad'), NEI('faregrad')],
  'ikke-vurdert': [JA(0.9), NEI('bratt-uten-varsel')],
  'utenfor-norge': [JA(0.9), NEI('bratt-uten-varsel')],
  mangler: [NEI('mangler-varsel'), NEI('mangler-varsel')],
};
export const CELLER = Object.keys(TABELL).flatMap((c) => ['tur', 'heis', 'bratt'].map((t) => `${c} · ${t}`));
export const VENT = ['mye-nysno', 'nysno-og-vind', 'regn-pa-sno'];

export const stengtDag = (perioder, dato) => {
  const md = dato.slice(5);
  return perioder.some(({ fra, til }) => (fra <= til ? md >= fra && md <= til : md >= fra || md <= til));
};

const osloDato = (tid) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo' }).format(new Date(tid));
const pluss = (dato, n) => new Date(Date.parse(`${dato}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** What the table demands for one place and day. Reasons in the contract's order. */
export function krav(type, fare, stengt, sjanse) {
  const utstedt = fare.status === 'varslet' || fare.status === 'tendens';
  const celle = TABELL[utstedt ? `${fare.status} ${fare.niva}` : fare.status] ?? TABELL.mangler;
  const svar = celle[type === 'tur' || type === 'heis' ? 0 : 1];
  if (!svar.rangert) return svar;
  if (stengt) return NEI('stengt');
  if (sjanse === null) return NEI('mangler-data');
  return svar;
}

/**
 * Judges one data folder (meta, steder, prognose, varsom, and treff if there).
 * Returns { feil, testet, celler, vent }: breaches, place-days judged, and the table cells and rule 5 sentences seen.
 */
export function sjekkSikkerhet(mappe) {
  const les = (navn) => JSON.parse(readFileSync(join(mappe, `${navn}.json`), 'utf8'));
  const feil = [];
  const celler = new Set();
  const vent = new Set();
  let testet = 0;

  const meta = les('meta');
  const steder = les('steder');
  const prognose = les('prognose');
  const varsom = les('varsom');
  if (meta.kjort !== prognose.kjort || meta.kjort !== varsom.kjort) feil.push('meta, prognose and varsom are from different runs');

  const dager = prognose.dager;
  if (dager[0] !== osloDato(meta.kjort)) feil.push(`day 0 is ${dager[0]}, but the run was made ${osloDato(meta.kjort)} in Oslo`);
  if (dager.length !== 9 || dager.some((d, q) => d !== pluss(dager[0], q))) feil.push('dager is not today to +8, one day apart');

  const ider = new Set(steder.map((s) => s.id));
  for (const id of Object.keys(prognose.steder)) if (!ider.has(id)) feil.push(`${id}: in prognose.json, not in steder.json`);
  const regioner = new Map(varsom.regioner.map((r) => [r.id, r]));

  for (const sted of steder) {
    const rader = prognose.steder[sted.id]?.dager;
    if (!rader || rader.length !== dager.length) {
      feil.push(`${sted.id}: no forecast, or not ${dager.length} days`);
      continue;
    }
    for (const [q, d] of rader.entries()) {
      testet++;
      const krev = (ok, tekst) => {
        if (!ok) feil.push(`${sted.id}, ${d.dato}: ${tekst}`);
      };
      const fare = d.fare;
      const utstedt = fare.status === 'varslet' || fare.status === 'tendens';
      krev(d.dato === dager[q], 'the date is not the one in dager');
      // Rules 2 and 3: a level only where Varsom issued one, shown as published, for that date.
      krev(utstedt ? [1, 2, 3, 4, 5].includes(fare.niva) : fare.niva === null, `status "${fare.status}" with level ${fare.niva}`);
      krev(sted.land !== 'SE' || (fare.status === 'utenfor-norge' && fare.niva === null), 'a Norwegian warning on a Swedish place');
      krev(sted.land !== 'NO' || fare.status !== 'utenfor-norge', '"utenfor-norge" on a Norwegian place');
      krev(q < 5 || fare.niva === null, 'a danger level five or more days ahead');
      krev(fare.status !== 'mangler' || q < 2, '"mangler" after tomorrow');
      if (sted.land === 'NO') {
        const region = regioner.get(sted.varsomRegion);
        const dag = region?.dager.find((x) => x.dato === d.dato);
        krev(fare.region === sted.varsomRegion, `warning for region ${fare.region}, the place is in ${sted.varsomRegion}`);
        krev(!!dag && isDeepStrictEqual(dag.fare, fare), 'the warning differs from varsom.json for this region and date');
        if (utstedt) {
          krev(region?.hentet != null, 'a level from a region that was never fetched');
          krev(typeof fare.publisert === 'string' && Date.parse(fare.publisert) <= Date.parse(meta.kjort) + 3_600_000, 'a level without a believable issue time');
        }
      }
      // Rule 4.
      const sjanse = d.sjanse;
      krev(sjanse === null || (Number.isInteger(sjanse) && sjanse >= 0 && sjanse <= 95), `chance ${sjanse} outside 0-95`);
      krev(d.modus.pudder === sjanse, 'modus.pudder differs from sjanse');
      const stengt = stengtDag(sted.stengt, d.dato);
      const ventet = krav(sted.type, fare, stengt, sjanse);
      krev(isDeepStrictEqual(d.rangering, ventet), `ranking table broken: ${JSON.stringify(d.rangering)} where ${JSON.stringify(ventet)} is required`);
      celler.add(`${utstedt ? `${fare.status} ${fare.niva}` : fare.status} · ${sted.type}`);
      // Rule 5, as far as the published numbers show it (rain and the ridge wind's maximum are not published).
      const nysno = Math.max(d.nysno24 ?? 0, d.nysnoDag ?? 0);
      krev(nysno < 30 || d.vent !== null, `${nysno} cm new snow and no rule 5 sentence`);
      krev(!(nysno >= 20 && (d.vind ?? 0) > 10) || d.vent === 'nysno-og-vind' || d.vent === 'regn-pa-sno', `${nysno} cm and ${d.vind} m/s without the wind sentence`);
      krev(d.vent === null || VENT.includes(d.vent), `unknown rule 5 value ${d.vent}`);
      if (d.vent) vent.add(d.vent);
    }
  }
  if (!testet) feil.push('no places to judge');

  // Rule 1 on every text we publish. varsom.json is the official text and is only quoted.
  for (const navn of ['meta', 'steder', 'prognose', 'treff']) {
    let innhold;
    try {
      innhold = les(navn);
    } catch (e) {
      if (navn === 'treff' && e.code === 'ENOENT') continue;
      throw e;
    }
    for (const [nokkel, tekst] of strenger(innhold)) {
      if (nokkel === 'url' || nokkel === 'lenke' || nokkel === 'anlegg') continue;
      const funn = forbudteOrd(utenStedsnavn(nokkel, tekst, navneunntak(steder)));
      if (funn.length) feil.push(`${navn}.json "${nokkel}": ${funn.join(', ')} in "${tekst.slice(0, 80)}"`);
    }
  }
  return { feil, testet, celler, vent };
}
