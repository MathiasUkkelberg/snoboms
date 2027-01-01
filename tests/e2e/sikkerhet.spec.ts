// docs/SAFETY.md on the screen. Every cell of the ranking table on every day of the synthetic set, the danger beside
// the front page sentence in every state it can have, and the steep lines behind their switch.
import { CELLER } from '../../scripts/lib/sikkerhet.mjs';
import {
  B_REGION, dagNavn, FAST, lister, merkeTittel, SVERIGE, VENT_TEKST, type Datasett, type Rad,
} from '../../scripts/lib/forventet.ts';
import {
  alderMeta, apneSide, bare, expect, hentetFor, ider, kort, kunMobil, les, lesSide, medMeta, ordtest, sider, test, velgDag, vis, visBratte, type Kort,
  type OmradeData, type Sett,
} from './hjelp.ts';

// 12:00Z is 13:00 in Norway: today is the chosen day.
const NA = '2026-12-31T12:00:00Z';

const NIVA = ['', 'Liten', 'Moderat', 'Betydelig', 'Stor', 'Meget stor'];
const celle = (r: Rad) => `${r.dag.fare.status}${r.dag.fare.niva ? ` ${r.dag.fare.niva}` : ''} · ${r.sted.type}`;

/** What one card must look like for one place and day. */
function sjekkKort(k: Kort, r: Rad, d: Datasett, iDag: string): void {
  const hvor = `${r.sted.id} ${r.dag.dato}`;
  const { fare, vent } = r.dag;
  const region = d.varsom.regioner.find((x) => x.id === r.sted.varsomRegion);
  expect(k.tittel, hvor).toBe(merkeTittel(fare, vent));
  expect(k.fareStatus, hvor).toBe(fare.status);

  // Rules 2 and 3: a level and a colour only where Varsom issued one. Never blank.
  if (fare.status === 'varslet' || fare.status === 'tendens') {
    expect(k.rute, hvor).toContain(`fm-niva-${fare.niva}`);
    expect(k.ruteTekst, hvor).toBe(String(fare.niva));
  } else {
    expect(k.rute, hvor).not.toMatch(/fm-niva/);
    expect(k.ruteTekst, hvor).toBe(fare.status === 'mangler' ? '!' : '');
    expect(k.rute, hvor).toContain(fare.status === 'mangler' ? 'fm-mangler' : 'fm-skravert');
    expect(k.fareTekst, hvor).not.toMatch(/Faregrad \d|Liten|Moderat|Betydelig/);
  }
  if (fare.status === 'ikke-vurdert' && region?.type === 'B') expect(k.fareTekst, hvor).toContain(B_REGION);

  // Rule 5, word for word, and with it the line that says no warning is coming.
  expect(k.vent, hvor).toBe(vent ? VENT_TEKST[vent] : null);
  if (vent && fare.status === 'ikke-vurdert' && region?.type === 'B') expect(k.ventEtter, hvor).toBe(B_REGION);
  if (vent && fare.status === 'utenfor-norge') expect(k.ventEtter, hvor).toBe(SVERIGE);
  // Level 3 and "vent" come first in the card. Otherwise the badge stands under the name.
  expect(k.fareForHode, hvor).toBe(vent !== null || (fare.niva ?? 0) >= 3);

  // Rule 4.
  expect(k.urangert, hvor).toBe(!r.rang.rangert);
  if (r.rang.rangert) {
    expect(k.sjanse, hvor).toBe(`${r.dag.sjanse}%`);
    expect(k.ikke, hvor).toBeNull();
    if (r.rang.faktor === 0.7) expect(k.ned, hvor).toMatch(/Flyttet ned på lista/);
    if (r.sted.type === 'bratt') expect(k.skredproblem, `${hvor}: the avalanche problem, without opening`).toBe(true);
  } else {
    expect(k.sjanse, `${hvor}: no chance number in front of an unranked place`).toBeNull();
    expect(k.forst, `${hvor}: the reason comes first`).toBe('kort-ikke');
    const dag = dagNavn(r.dag.dato, iDag);
    if (r.rang.hvorforIkke === 'faregrad') {
      const forventet = r.sted.type === 'bratt' && fare.niva === 3
        ? `Bratte linjer rangeres ikke ${fare.status === 'tendens' ? 'når tendensen fra Varsom er' : 'ved faregrad'} 3 Betydelig.`
        : fare.status === 'tendens' ? `Ikke ${dag}: tendensen fra Varsom er ${fare.niva} ${NIVA[fare.niva!]}.`
        : `Ikke ${dag}: faregrad ${fare.niva} ${NIVA[fare.niva!]}.`;
      expect(k.ikke, hvor).toBe(forventet);
    } else {
      expect(k.ikke, hvor).toBe({
        'mangler-varsel': 'Ikke rangert: skredvarselet kunne ikke hentes.',
        'bratt-uten-varsel': 'Ikke rangert: bratte linjer rangeres bare med publisert faregrad 1 eller 2.',
        stengt: 'Ikke rangert: stengt i denne perioden.',
        'mangler-data': 'Ikke rangert: vi mangler data for denne dagen.',
      }[r.rang.hvorforIkke]);
    }
  }
}

/** The place page says the same about the danger as the card does, and nothing about the snow stands before it. */
function sjekkStedside(k: Awaited<ReturnType<typeof lesSide>>, r: Rad, d: Datasett, dato: string): void {
  const hvor = `page of ${r.sted.id} ${dato}`;
  const { fare, vent } = r.dag;
  const region = d.varsom.regioner.find((x) => x.id === r.sted.varsomRegion);
  expect(k.dag, hvor).toBe(String(Number(dato.slice(8))));
  expect(k.tittel, hvor).toBe(merkeTittel(fare, vent));
  expect(k.fareStatus, hvor).toBe(fare.status);
  if (fare.status === 'varslet' || fare.status === 'tendens') {
    expect(k.rute, hvor).toContain(`fm-niva-${fare.niva}`);
    expect(k.ruteTekst, hvor).toBe(String(fare.niva));
  } else {
    expect(k.rute, hvor).not.toMatch(/fm-niva/);
    expect(k.rute, hvor).toContain(fare.status === 'mangler' ? 'fm-mangler' : 'fm-skravert');
    expect(k.fareTekst, hvor).not.toMatch(/Faregrad \d|Liten|Moderat|Betydelig/);
  }
  if (fare.status === 'ikke-vurdert' && region?.type === 'B') expect(k.fareTekst, hvor).toContain(B_REGION);
  expect(k.vent, hvor).toBe(vent ? VENT_TEKST[vent] : null);
  if (vent && fare.status === 'utenfor-norge') expect(k.ventEtter, hvor).toBe(SVERIGE);
  expect(k.fareForSjanse, `${hvor}: the danger stands before the chance`).toBe(true);
  expect(k.forFaren, `${hvor}: snow before the danger`).toEqual([]);
  expect(k.regel10, `${hvor}: rule 10`).toBe(true);
  if (r.rang.rangert) {
    expect(k.sjanse, hvor).toBe(`${r.dag.sjanse}%`);
    expect(k.ikke, hvor).toBeNull();
    if (r.sted.type === 'bratt') expect(k.skredproblem, `${hvor}: the avalanche problem, without opening`).toBe(true);
  } else {
    expect(k.sjanse, `${hvor}: no chance number for an unranked place`).toBeNull();
    expect(k.ikke, hvor).toMatch(/^(Ikke |Bratte linjer rangeres ikke )/);
  }
}

/** All three lists on screen for one day, in order, card by card. Collects the table cells seen. */
async function sjekkSide(page: Parameters<typeof kort>[0], d: Datasett, dato: string, na: Date, celler: Set<string>): Promise<void> {
  const l = lister(d, dato, na);
  const iDag = na.toISOString().slice(0, 10);
  for (const [del, rader] of [['#lista', l.turer.rangert], ['urangert', l.turer.urangert], ['bratte', [...l.bratte.rangert, ...l.bratte.urangert]]] as const) {
    const skjerm = await kort(page, del);
    expect(ider(skjerm), `${del} on ${dato}`).toEqual(ider([...rader]));
    skjerm.forEach((k, i) => sjekkKort(k, rader[i]!, d, iDag));
    rader.forEach((r) => celler.add(celle(r)));
  }
}

test('every cell of the ranking table, on every day of the set', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(150_000);
  const d = les('sikkerhet');
  await vis(page, vakt, d, NA);
  await visBratte(page);
  const celler = new Set<string>();
  for (const dato of d.prognose.dager) {
    await velgDag(page, d.prognose.dager, dato);
    await sjekkSide(page, d, dato, new Date(NA), celler);
  }
  expect(CELLER.filter((c) => !celler.has(c)), 'cells of the table that were never on screen').toEqual([]);
  await ordtest(page, d);
  // Rule 10 in every card.
  expect(await page.$$eval('article.kort', (alle) => alle.filter((k) => !k.querySelector('[data-tekst="sikkerhet.fast"]')).length)).toBe(0);
});

test('every place page carries the same danger as the ranking table', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(240_000);
  const d = les('sikkerhet');
  await vis(page, vakt, d, NA);
  const celler = new Set<string>();
  // A day with warnings and one beyond them.
  for (const dato of [d.prognose.dager[0]!, d.prognose.dager[5]!]) {
    await velgDag(page, d.prognose.dager, dato);
    const l = lister(d, dato, new Date(NA));
    const rader = [l.turer, l.bratte].flatMap((g) => [...g.rangert, ...g.urangert]);
    await sider(page, rader.map((r) => r.sted), async (sted) => {
      const r = rader.find((x) => x.sted.id === sted.id)!;
      sjekkStedside(await lesSide(page), r, d, dato);
      celler.add(celle(r));
    });
    await apneSide(page, rader[0]!.sted);
    await ordtest(page, d);
    await page.locator('.side-tilbake').click();
  }
  expect(CELLER.filter((c) => !celler.has(c)), 'cells of the table that never had a page on screen').toEqual([]);
});

test('the warning on a place page is the published one for that region and day', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(180_000);
  const d = les('normal');
  await vis(page, vakt, d, '2026-12-31T16:00:00Z');
  let varsler = 0;
  for (const dato of d.prognose.dager.slice(0, 3)) {
    await velgDag(page, d.prognose.dager, dato);
    await sider(page, d.steder, async (sted) => {
      const region = d.steder.find((x) => x.id === sted.id)!.varsomRegion;
      const nb = d.varsom.regioner.find((r) => r.id === region)?.dager.find((x) => x.dato === dato)?.nb as
        { hovedbudskap: string; problemer: { type: string }[] } | null | undefined;
      const side = page.locator('.stedet article.side');
      await expect(side.locator('[data-tekst="sikkerhet.fast"]').last()).toHaveText(FAST);
      // Without a published text there is nothing to unfold: the badge says what we know.
      if (!nb) await expect(side.locator('.side-fare details')).toHaveCount(0);
      else {
        await side.locator('.side-fare summary').click();
        await expect(side.locator('.side-fare .varsel-hoved')).toBeVisible();
        expect((await side.locator('.varsel-hoved').textContent())?.trim(), `${sted.id} ${dato}`).toBe(nb.hovedbudskap.trim());
        await expect(side.locator('.varsel .problem')).toHaveCount(nb.problemer.length);
        await ordtest(page, d);
        varsler++;
      }
    });
  }
  expect(varsler, 'warnings compared').toBeGreaterThan(0);
});

/** Why nothing is ranked, when that is so: the whole sentence, so a wrong reason can't pass. */
const INGEN = {
  faregrad: 'Ingen turer rangert i dag: faregrad eller tendens 4 eller 5 der vi har steder.',
  'mangler-varsel': 'Ingen turer rangert i dag: skredvarselet kunne ikke hentes.',
  stengt: 'Ingen turer rangert i dag: stedene er stengt.',
  blandet: 'Ingen turer rangert i dag. Grunnen står på hvert sted.',
};

/** One place alone on the front page (or a few that can't be ranked), so the sentence has to be about it. */
const ENE: { navn: string; id: string; med?: string; vent?: string; stengt?: true; ingen?: keyof typeof INGEN }[] = [
  ...[1, 2, 3].map((n) => ({ navn: `level ${n}`, id: `varslet-${n}-tur` })),
  { navn: 'level 4', id: 'varslet-4-tur', ingen: 'faregrad' },
  { navn: 'level 5', id: 'varslet-5-tur', ingen: 'faregrad' },
  { navn: 'closed', id: 'varslet-1-tur', stengt: true, ingen: 'stengt' },
  { navn: 'level 4 and warning not fetched', id: 'varslet-4-tur', med: 'mangler-tur', ingen: 'blandet' },
  { navn: 'level 3 at a lift', id: 'varslet-3-heis' },
  { navn: 'tendency 3', id: 'tendens-3-tur' },
  { navn: 'tendency 4', id: 'tendens-4-tur', ingen: 'faregrad' },
  { navn: 'not assessed', id: 'ikke-vurdert-tur' },
  { navn: 'B region', id: 'b-region-tur' },
  { navn: 'Sweden', id: 'sverige-tur' },
  { navn: 'warning not fetched', id: 'mangler-tur', ingen: 'mangler-varsel' },
  { navn: 'much new snow', id: 'vent-mye-nysno-tur' },
  { navn: 'new snow and wind', id: 'vent-nysno-og-vind-tur' },
  { navn: 'rain on snow', id: 'vent-regn-pa-sno-tur' },
  { navn: 'B region and new snow', id: 'b-region-tur', vent: 'mye-nysno' },
  { navn: 'Sweden and rain', id: 'sverige-tur', vent: 'regn-pa-sno' },
];

test('the front page sentence never stands without its danger', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(150_000);
  const iDag = '2026-12-31';
  const s = await vis(page, vakt, les('sikkerhet'), NA);
  for (const sak of ENE) {
    const d = bare(les('sikkerhet'), sak.id, ...(sak.med ? [sak.med] : []));
    if (sak.vent) d.prognose.steder[sak.id]!.dager.forEach((x) => { x.vent = sak.vent!; });
    if (sak.stengt) {
      // As the pipeline writes it: the period on the place, and no rank on the days inside it.
      d.steder[0]!.stengt = [{ fra: '12-01', til: '01-31', grunn: { nb: 'Vinterstengt område.', en: null }, url: 'https://www.varsom.no/' } as { fra: string; til: string }];
      d.prognose.steder[sak.id]!.dager.forEach((x) => { x.rangering = { rangert: false, hvorforIkke: 'stengt' }; });
    }
    s.data = d;
    await page.reload();
    await expect(page.locator('.forside'), sak.navn).toBeVisible();
    const topp = lister(d, iDag, new Date(NA)).turer.rangert[0];
    const h1 = page.locator('h1');
    expect(topp === undefined, `${sak.navn}: ranked or not`).toBe(sak.ingen !== undefined);
    if (topp) {
      const { fare, vent } = topp.dag;
      await expect(h1, sak.navn).toContainText('i dag');
      await expect(h1, sak.navn).toContainText(topp.sted.navn);
      const felt = page.locator('section.svar > .farefelt');
      await expect(felt, sak.navn).toBeVisible();
      await expect(felt.locator('.fm-tittel'), sak.navn).toHaveText(`Snøskredfare: ${merkeTittel(fare, vent)}`);
      if (vent) await expect(felt.locator('.vent strong'), sak.navn).toHaveText(VENT_TEKST[vent]!);
      if (sak.id === 'b-region-tur') await expect(felt, sak.navn).toContainText(B_REGION);
      if (sak.id === 'sverige-tur') await expect(felt, sak.navn).toContainText(SVERIGE);
      // Level 3 and "vent" are read before the sentence.
      const forSetningen = await page.$eval('section.svar', (e) => {
        const barn = Array.from(e.children);
        return barn.findIndex((x) => x.classList.contains('farefelt')) < barn.findIndex((x) => x.tagName === 'H1');
      });
      expect(forSetningen, sak.navn).toBe(vent !== null || (fare.niva ?? 0) >= 3);
      // And it starts on the first screen of a phone, without scrolling.
      const boks = (await felt.boundingBox())!;
      expect(boks.y, `${sak.navn}: the danger starts below the first screen`).toBeLessThan(page.viewportSize()!.height - 40);
    } else {
      // Nothing ranked: why, and no name.
      await expect(h1, sak.navn).toHaveText(INGEN[sak.ingen!]);
      await expect(h1, sak.navn).not.toContainText('Syntetisk');
      await expect(page.locator('section.svar .sjanse'), sak.navn).toHaveCount(0);
    }
    await expect(page.locator('footer [data-tekst="sikkerhet.fast"]'), sak.navn).toHaveText(FAST);
    await ordtest(page, d);
    // The same danger on the place's own page.
    const sted = d.steder.find((x) => x.id === sak.id)!;
    await apneSide(page, sted);
    const side = await lesSide(page);
    const dag = d.prognose.steder[sak.id]!.dager[0]!;
    expect(side.tittel, sak.navn).toBe(merkeTittel(dag.fare, dag.vent));
    expect(side.vent, sak.navn).toBe(dag.vent ? VENT_TEKST[dag.vent] : null);
    if (sak.ingen) expect(side.sjanse, sak.navn).toBeNull();
    await ordtest(page, d);
    await page.locator('.side-tilbake').click();
  }
});

test('steep lines are behind a switch that is off, and never in the sentence', async ({ page, vakt }) => {
  const d = bare(les('sikkerhet'), 'varslet-1-tur', 'varslet-1-bratt');
  d.prognose.steder['varslet-1-bratt']!.dager.forEach((x) => { x.sjanse = 95; (x.modus as { pudder: number }).pudder = 95; });
  await vis(page, vakt, d, NA);
  await expect(page.locator('h1')).toContainText('(tur)');
  await expect(page.locator('h1')).not.toContainText('(bratt)');
  await expect(page.locator('article[id="varslet-1-bratt"]')).toHaveCount(0);
  const bryter = page.getByRole('switch', { name: 'Vis bratte turer (1)' });
  await expect(bryter).toHaveAttribute('aria-checked', 'false');
  await bryter.click();
  await expect(bryter).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('section[aria-labelledby="bratte"] article')).toHaveCount(1);
  await expect(page.locator('#lista article[id="varslet-1-bratt"]')).toHaveCount(0);
  await expect(page.locator('h1')).not.toContainText('(bratt)');
  // Not remembered.
  await page.reload();
  await expect(page.locator('.forside')).toBeVisible();
  await expect(bryter).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('article[id="varslet-1-bratt"]')).toHaveCount(0);
});

test('an old warning never lifts a place', async ({ page, vakt }, info) => {
  kunMobil(info);
  // Only the warnings are 13 h old.
  const d = medMeta(les('sikkerhet'), alderMeta('meta-bare-varsom-13t'));
  const na = new Date(NA);
  await vis(page, vakt, d, NA);
  await visBratte(page);
  const l = lister(d, d.prognose.dager[0]!, na);
  expect(l.bratte.rangert, 'no steep line may be ranked on an old warning').toEqual([]);
  expect(ider(await kort(page, '#lista'))).toEqual(ider(l.turer.rangert));
  expect((await kort(page, 'bratte')).every((k) => k.urangert && k.sjanse === null)).toBe(true);
  const en = (await kort(page, '#lista')).find((k) => k.id === 'varslet-1-tur')!;
  expect(en.ned).toBe('Varselet er gammelt, derfor litt ned på lista.');
  expect(en.fareTekst).toContain('Kan være utdatert.');
});

// ── Days ahead: nothing is pointed out without its danger (spec phase-2 §6) ──

/** The synthetic set with these places, and one area per region with the best day on `dato`. */
function medOmrader(d: Sett, ider: string[], dato: string | null): Sett {
  const omrader: OmradeData[] = ider.map((id) => {
    const sted = d.steder.find((x) => x.id === id)!;
    return {
      region: sted.varsomRegion ?? 9001, navn: `Område ${id}`, antall: 3, retning: 'likt', besteDag: dato,
      dager: d.prognose.dager.map((x) => ({ dato: x, sjanse: 70, nysno: 5, vind: 3, temp: -6, regn: false, sprik: 'enig', vent: null })),
    };
  });
  for (const id of ider) Object.assign(d.prognose.steder[id]!, { besteDag: dato });
  return { ...d, omrader: { kjort: d.meta.kjort, omrader } };
}

test('a best day is never pointed out at level 4–5 or without a warning, and always stands with its danger', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(120_000);
  const saker = ['varslet-1-tur', 'varslet-3-tur', 'varslet-4-tur', 'varslet-5-tur', 'tendens-4-tur', 'mangler-tur', 'ikke-vurdert-tur', 'sverige-tur'];
  const dager = les('sikkerhet').prognose.dager;
  const dato = dager[1]!;
  const d = medOmrader(les('sikkerhet'), saker, dato);
  await vis(page, vakt, d, NA);
  await expect(page.locator('.neste .omrade')).toHaveCount(saker.length);
  const na = new Date(NA);
  const rader = lister(d, dato, na).turer;
  for (const id of saker) {
    const sted = d.steder.find((x) => x.id === id)!;
    const region = sted.varsomRegion ?? 9001;
    const fare = d.prognose.steder[id]!.dager.find((x) => x.dato === dato)!.fare;
    const omrade = page.locator(`.neste .omrade[data-region="${region}"]`);
    const pekes = fare.status !== 'mangler' && (fare.niva ?? 0) < 4;
    await expect(omrade.locator('.beste-dag'), `${id}: area`).toHaveCount(pekes ? 1 : 0);
    // Never without a badge: for the day it points to, else for today.
    const vist = pekes ? fare : d.prognose.steder[id]!.dager[0]!.fare;
    await expect(omrade.locator('.farefelt .fm-tittel').first(), `${id}: area`).toContainText(merkeTittel(vist, null));
    // The place page shows a best day only if the ranking ranks it.
    await apneSide(page, sted);
    const beste = page.locator('.stedet .beste');
    const rangert = rader.rangert.some((r) => r.sted.id === id);
    await expect(beste, `${id}: page`).toHaveCount(rangert ? 1 : 0);
    if (rangert) await expect(beste.locator('.farefelt .fm-tittel'), `${id}: page`).toContainText(merkeTittel(fare, null));
    await page.locator('.side-tilbake').click();
  }
  await ordtest(page, d);
});

test('rule 5 in an area stands before anything about its snow', async ({ page, vakt }, info) => {
  kunMobil(info);
  const dager = les('sikkerhet').prognose.dager;
  const d = medOmrader(les('sikkerhet'), ['varslet-2-tur'], dager[1]!);
  d.omrader!.omrader[0]!.dager[1]!.vent = 'mye-nysno';
  await vis(page, vakt, d, NA);
  const omrade = page.locator('.neste .omrade');
  await expect(omrade.locator('.vent strong').first()).toHaveText(VENT_TEKST['mye-nysno']!);
  const forst = await omrade.evaluate((e) => {
    const barn = Array.from(e.children);
    return barn.findIndex((x) => x.classList.contains('farefelt')) < barn.findIndex((x) => x.classList.contains('omrade-retning'));
  });
  expect(forst).toBe(true);
  await ordtest(page, d);
});

// Rules 1 and 2: a snow pit is how a skier judges stability, so the drawing must say what it can't show, and nothing on the
// page may read as "the base is solid". Written out here: these are the safety words themselves.
const SJAKT = {
  nb: 'Modellen ser ikke svake lag. Tegningen sier ingenting om skredfare.',
  en: "The model can't see weak layers. The drawing says nothing about avalanche danger.",
};
for (const sprak of ['nb', 'en'] as const) {
  test(`every snow pit says it shows no weak layers (${sprak})`, async ({ page, vakt }, info) => {
    kunMobil(info);
    const d = les('normal');
    await vis(page, vakt, d, '2026-12-31T16:00:00Z', sprak === 'en' ? './?lang=en' : './');
    await visBratte(page);
    for (const type of ['tur', 'bratt']) {
      await apneSide(page, d.steder.find((x) => x.type === type)!);
      await expect(page.locator('.sjakt h4'), type).toBeVisible();
      await expect(page.locator('.sjakt h4'), type).toContainText(SJAKT[sprak]);
      await expect(page.locator('.stedet'), type).not.toContainText(/fast underlag|firm base|god såle|good base/i);
      await page.locator('.side-tilbake').click();
    }
  });
}

// SAFETY rule 3, launch item L1: a tendency of 1 or 2 is not a published level, so nothing about it wears a level colour.
// Every region gets that tendency, so any level colour on the page could only come from it.
const nivafarger = (side: Parameters<typeof kort>[0]) => side.evaluate(() => {
  const farge = (n: number): string => {
    const e = document.body.appendChild(document.createElement('i'));
    e.className = 'faremerke';   // the level colours are defined there, not on :root
    e.style.color = `var(--eaws-${n})`;
    const ut = getComputedStyle(e).color;
    e.remove();
    return ut;
  };
  const eaws = new Map([1, 2, 3, 4].map((n) => [farge(n), n]));
  const funn = new Set<string>();
  for (const e of document.querySelectorAll('body *')) {
    const s = getComputedStyle(e);
    const farger = [s.backgroundColor, e instanceof SVGElement ? s.fill : '', ...(['Top', 'Right', 'Bottom', 'Left'] as const)
      .filter((k) => parseFloat(s[`border${k}Width`]) > 0 && s[`border${k}Style`] !== 'none').map((k) => s[`border${k}Color`])];
    for (const f of farger) if (eaws.has(f)) funn.add(`${e.getAttribute('class')}: eaws-${eaws.get(f)}`);
  }
  return { farger: eaws.size, funn: [...funn] };
});
for (const niva of [1, 2] as const) {
  test(`a tendency of ${niva} has no level colour in the list, on a place page or in the map strip`, async ({ page, vakt }, info) => {
    kunMobil(info);
    const d = structuredClone(hentetFor(les('normal'), NA));
    // The list and the place page read the forecast's copy of the danger, the map strip reads the warnings.
    for (const x of [...d.varsom.regioner, ...Object.values(d.prognose.steder)]) {
      for (const dag of x.dager) Object.assign(dag.fare, { status: 'tendens', niva, publisert: '2026-12-31T14:36:39Z' });
    }
    const uten = async (hvor: string, merke: string): Promise<void> => {
      await expect(page.locator(merke).first(), `${hvor}: a tendency badge is there to judge`).toBeVisible({ timeout: 20_000 });
      expect(await nivafarger(page), hvor).toEqual({ farger: 4, funn: [] });
    };
    await vis(page, vakt, d, NA);
    await uten('list', '#lista .fm-tendens');
    await apneSide(page, d.steder.find((s) => s.type !== 'bratt' && s.land === 'NO')!);
    await uten('place page', '.stedet .side-fare .fm-tendens');
    await page.locator('.side-tilbake').click();
    await page.getByRole('button', { name: 'Kart', exact: true }).click();
    await uten('map strip', '.kart-stripe .fm-tendens');
  });
}
