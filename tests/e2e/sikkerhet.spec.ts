// docs/SAFETY.md on the screen. Every cell of the ranking table on every day of the synthetic set, the danger beside
// the front page sentence in every state it can have, and the steep lines behind their switch.
import { CELLER } from '../../scripts/lib/sikkerhet.mjs';
import {
  B_REGION, dagNavn, FAST, lister, merkeTittel, SVERIGE, VENT_TEKST, type Datasett, type Rad,
} from '../../scripts/lib/forventet.ts';
import {
  alderMeta, apneAlle, bare, expect, ider, kort, kunMobil, les, medMeta, ordtest, test, velgDag, vis, visBratte, type Kort,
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
  await apneAlle(page);
  await ordtest(page, d);
  // Rule 10 in every card.
  expect(await page.$$eval('article.kort', (alle) => alle.filter((k) => !k.querySelector('[data-tekst="sikkerhet.fast"]')).length)).toBe(0);
});

test('the warning in an opened card is the published one for that region and day', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, '2026-12-31T16:00:00Z');
  await visBratte(page);
  let varsler = 0;
  for (const dato of d.prognose.dager.slice(0, 3)) {
    await velgDag(page, d.prognose.dager, dato);
    await apneAlle(page);
    for (const sted of d.steder) {
      const nb = d.varsom.regioner.find((r) => r.id === sted.varsomRegion)?.dager.find((x) => x.dato === dato)?.nb as
        { hovedbudskap: string; problemer: { type: string }[] } | null | undefined;
      const k = page.locator(`article[id="${sted.id}"]`);
      if (!nb) await expect(k.locator('.varsel-ingen')).toHaveCount(1);
      else {
        expect((await k.locator('.varsel-hoved').textContent())?.trim(), `${sted.id} ${dato}`).toBe(nb.hovedbudskap.trim());
        await expect(k.locator('.varsel .problem')).toHaveCount(nb.problemer.length);
        varsler++;
      }
    }
    await ordtest(page, d);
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
    await apneAlle(page);
    await ordtest(page, d);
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
  await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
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
