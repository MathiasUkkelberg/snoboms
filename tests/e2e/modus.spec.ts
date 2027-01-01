// The modes (spec phase-2 §6, criterion 10, and docs/SAFETY.md in every one of them): only Pudder shows a percentage, the
// danger ranks and shows the same way in all, Vårføre is hidden until 1 March and unless its test came out `lovende` or
// `bevist`, and Stormdag's line is always there.
import type { Page } from '@playwright/test';
import { lister, merkeTittel, trinnFor, VENT_TEKST, type Datasett, type Rad } from '../../scripts/lib/forventet.ts';
import {
  apneSide, dagerFra, expect, flytt, hentetFor, ider, kort, kunMobil, les, lesSide, ordtest, test, velgDag, vis, visBratte, type Sett,
} from './hjelp.ts';

const NA = '2026-12-31T12:00:00Z';
const NAVN = { pudder: 'Pudder', blatur: 'Blåtur', stormdag: 'Stormdag', varfore: 'Vårføre' } as const;
type Modus = keyof typeof NAVN;
const STORMDAG = 'Mindre vind under tregrensa, ikke mindre skredfare. Sjekk varselet og hva som ligger over deg.';

/**
 * SAFETY rule 5 in a mode, written out here and not taken from the contract: Stormdag sends people to the forest, so what
 * holds there counts too.
 */
const ventI = (dag: Rad['dag'], modus: Modus): string | null =>
  dag.vent ?? (modus === 'stormdag' ? (dag.ventSkog as string | null | undefined) ?? null : null);

const verdi = (r: Rad, modus: Modus): number | null => {
  const v = (r.dag.modus as Record<Modus, number | null>)[modus];
  // A mode value 0 means the day doesn't meet the mode's conditions: not in the list.
  return r.rang.rangert && v !== null && (modus === 'pudder' || v > 0) ? v * r.rang.faktor : null;
};
const paRang = (modus: Modus) => (a: Rad, b: Rad): number =>
  Math.round(verdi(b, modus)! * 1000) - Math.round(verdi(a, modus)! * 1000)
  || (b.dag.losSno ?? -1) - (a.dag.losSno ?? -1) || a.sted.navn.localeCompare(b.sted.navn, 'nb');

/** The three lists as a mode must show them, worked out from the ranking table and the mode's own values. */
function ventet(d: Datasett, dato: string, na: Date, modus: Modus) {
  const l = lister(d, dato, na);
  const alle = (g: 'turer' | 'bratte') => [...l[g].rangert, ...l[g].urangert];
  const del = (g: 'turer' | 'bratte') => ({
    rangert: alle(g).filter((r) => verdi(r, modus) !== null).sort(paRang(modus)),
    urangert: alle(g).filter((r) => !r.rang.rangert).sort((a, b) => a.sted.navn.localeCompare(b.sted.navn, 'nb')),
  });
  return { turer: del('turer'), bratte: del('bratte') };
}
/** The set with this verdict on Vårføre in its treff.json. null = none at all. */
function medDom(d: Sett, dom: 'bevist' | 'lovende' | 'ikke-stottet' | 'ikke-testet' | null): Sett {
  const andre = d.treff.pastander.filter((p) => p.id !== 'varfore');
  const ny = dom === null ? [] : [{ id: 'varfore', dom, tekst: { nb: 'Oppdiktet dom om Vårføre.', en: null } }];
  return { ...d, treff: { ...d.treff, pastander: [...andre, ...ny] } };
}
const velgModus = async (page: Page, modus: Modus) => {
  const knapp = page.locator('.forside .modus button', { hasText: NAVN[modus] });
  await knapp.click();
  await expect(knapp).toHaveAttribute('aria-pressed', 'true');
};

/** The synthetic set with values that tell the modes apart, so the order in a mode can't be Pudder's by chance. */
function medVerdier(): Sett {
  const d = les('sikkerhet');
  d.steder.forEach((s, i) => {
    d.prognose.steder[s.id]!.dager.forEach((x) => {
      const m = x.modus as Record<Modus, number | null>;
      if (m.pudder === null) return;
      m.blatur = (i * 13) % 97;                      // some are 0: left out of the list
      m.stormdag = 99 - ((i * 7) % 90);
      m.varfore = 30 + ((i * 11) % 60);
    });
  });
  return d;
}

async function sjekkModus(page: Page, d: Sett, dato: string, na: Date, modus: Modus): Promise<void> {
  const v = ventet(d, dato, na, modus);
  const liste = await kort(page, '#lista');
  const urangert = await kort(page, 'urangert');
  const bratte = await kort(page, 'bratte');
  expect(ider(liste), `${modus} ${dato}: ranked`).toEqual(ider(v.turer.rangert));
  expect(ider(urangert), `${modus} ${dato}: not ranked`).toEqual(ider(v.turer.urangert));
  expect(ider(bratte), `${modus} ${dato}: steep`).toEqual(ider([...v.bratte.rangert, ...v.bratte.urangert]));
  const rader = [...v.turer.rangert, ...v.turer.urangert, ...v.bratte.rangert, ...v.bratte.urangert];
  for (const k of [...liste, ...urangert, ...bratte]) {
    const r = rader.find((x) => x.sted.id === k.id)!;
    const vent = ventI(r.dag, modus);
    expect(k.tittel, `${modus} ${k.id}`).toBe(merkeTittel(r.dag.fare, vent));
    expect(k.vent, `${modus} ${k.id}`).toBe(vent ? VENT_TEKST[vent] : null);
    if (modus !== 'pudder') expect(k.sjanse, `${modus} ${k.id}: a number that isn't Pudder`).toBeNull();
  }
  if (modus !== 'pudder') {
    await expect(page.locator('.forside .svar .sjanse, .forside .listespalte .sjanse')).toHaveCount(0);
    expect((await page.locator('.forside .svar, .forside article.kort').allInnerTexts()).join(' '), `${modus}: a percentage`).not.toMatch(/\d\s?%/);
    for (const k of liste) await expect(page.locator(`article[id="${k.id}"] .utprovd`)).toHaveText(`${NAVN[modus]}: under utprøving`);
    // Vårføre's own line says how far its test got, in the words of "Treffer vi?".
    await expect(page.locator('.forside .modus')).toContainText(modus === 'varfore' ? 'Lovende, ikke bevist.' : 'Under utprøving.');
  }
  await expect(page.locator('.forside .stormdag-linje')).toHaveCount(modus === 'stormdag' ? 1 : 0);
  if (modus === 'stormdag') await expect(page.locator('.forside .stormdag-linje')).toHaveText(STORMDAG);
}

for (const modus of ['blatur', 'stormdag', 'varfore'] as const) {
  test(`${modus}: the danger ranks and shows as in Pudder, and no percentage`, async ({ page, vakt }, info) => {
    kunMobil(info);
    test.setTimeout(90_000);
    // Vårføre only exists from March: the same days, moved there.
    const dag0 = modus === 'varfore' ? '2027-03-05' : '2026-12-31';
    // Vårføre also needs a verdict that lets it be shown.
    const d = flytt(medDom(medVerdier(), 'lovende'), dagerFra('2026-12-31', dag0));
    const na = `${dag0}T12:00:00Z`;
    await vis(page, vakt, d, na);
    await velgModus(page, modus);
    await expect(page).toHaveURL(new RegExp(`[?&]modus=${modus}`));
    await visBratte(page);
    for (const dato of [d.prognose.dager[0]!, d.prognose.dager[1]!, d.prognose.dager[4]!]) {
      await velgDag(page, d.prognose.dager, dato);
      await sjekkModus(page, d, dato, new Date(na), modus);
      await ordtest(page, d);
    }
    // The place page in the mode: no percentage, the same danger, and the line about the forest.
    await velgDag(page, d.prognose.dager, d.prognose.dager[0]!);
    for (const id of ['varslet-2-tur', 'varslet-3-tur', 'varslet-4-tur', 'mangler-tur', 'varslet-1-bratt']) {
      const sted = d.steder.find((x) => x.id === id)!;
      await apneSide(page, sted);
      const side = await lesSide(page);
      const dag = d.prognose.steder[id]!.dager[0]!;
      expect(side.tittel, `${modus} ${id}`).toBe(merkeTittel(dag.fare, ventI(dag, modus)));
      expect(side.vent, `${modus} ${id}`).toBe(ventI(dag, modus) ? VENT_TEKST[ventI(dag, modus)!] : null);
      expect(side.sjanse, `${modus} ${id}`).toBeNull();
      await expect(page.locator('.stedet .side-sjanse')).not.toContainText(/\d\s?%/);
      await expect(page.locator('.stedet .beste'), `${modus}: the best day is about Pudder`).toHaveCount(0);
      await expect(page.locator('.stedet .stormdag-linje')).toHaveCount(modus === 'stormdag' ? 1 : 0);
      await ordtest(page, d);
      await page.locator('.side-tilbake').click();
    }
  });
}

test('level 4–5, a missing warning and steep lines without one are never ranked, whatever the mode values', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = medVerdier();
  for (const p of Object.values(d.prognose.steder)) {
    for (const x of p.dager) {
      const m = x.modus as Record<Modus, number | null>;
      if (m.pudder !== null) m.blatur = m.stormdag = 100;
    }
  }
  await vis(page, vakt, d, NA);
  await visBratte(page);
  for (const modus of ['blatur', 'stormdag'] as const) {
    await velgModus(page, modus);
    const rangert = [...await kort(page, '#lista'), ...(await kort(page, 'bratte')).filter((k) => !k.urangert)];
    expect(rangert.length).toBeGreaterThan(5);
    for (const k of rangert) expect(k.id, `${modus}: ranked`).not.toMatch(/^(varslet|tendens)-[45]-|^mangler-|^(varslet|tendens)-3-bratt|^(ikke-vurdert|b-region|sverige|tendens-\d)-bratt/);
  }
});

test('rain on snow in the forest only: Stormdag says it on card, answer and page, and Pudder does not', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = medVerdier();
  // Nothing at the card's height, rain in the forest. The first of them is made to stand first in Stormdag, the second is
  // the Swedish one, whose badge says something else when there is a rule 5 sentence.
  const [forst, sverige] = ['varslet-1-tur', 'sverige-tur'];
  for (const id of [forst!, sverige!]) {
    for (const x of d.prognose.steder[id]!.dager) {
      x.vent = null;
      x.ventSkog = 'regn-pa-sno';
      if (id === forst) (x.modus as Record<Modus, number | null>).stormdag = 100;
    }
  }
  const dato = d.prognose.dager[0]!;
  await vis(page, vakt, d, NA);
  await velgDag(page, d.prognose.dager, dato);
  for (const modus of ['stormdag', 'pudder', 'blatur', 'stormdag'] as const) {
    await velgModus(page, modus);
    const tekst = modus === 'stormdag' ? VENT_TEKST['regn-pa-sno']! : null;
    const liste = await kort(page, '#lista');
    for (const id of [forst!, sverige!]) {
      const k = liste.find((x) => x.id === id);
      if (!k) { expect(modus, `${id} is not in the list`).toBe('blatur'); continue; }
      expect.soft(k.vent, `${modus}: the card of ${id}`).toBe(tekst);
      if (tekst) expect.soft(k.fareForHode, `${modus}: rule 5 above the name of ${id}`).toBe(true);
    }
    if (modus === 'stormdag') {
      expect(liste[0]!.id).toBe(forst);
      // Level 1: only rule 5 can put the badge first, on the card and in the answer.
      expect.soft(liste[0]!.forst, 'first in the card').toContain('farefelt');
      const svar = page.locator('.forside section.svar');
      await expect.soft(svar.locator('.vent strong'), 'the answer').toHaveText(tekst!);
      expect.soft(await svar.evaluate((e) => {
        const alle = [...e.querySelectorAll('.farefelt, h1')];
        return alle[0]?.classList.contains('farefelt');
      }), 'the danger stands above the sentence').toBe(true);
    } else if (modus === 'pudder') {
      await expect.soft(page.locator('.forside section.svar .vent'), 'the answer in Pudder').toHaveCount(0);
    }
    for (const id of [forst!, sverige!]) {
      await apneSide(page, d.steder.find((x) => x.id === id)!);
      const side = await lesSide(page);
      expect.soft(side.vent, `${modus}: the page of ${id}`).toBe(tekst);
      expect.soft(side.tittel, `${modus}: ${id}`).toBe(merkeTittel(d.prognose.steder[id]!.dager[0]!.fare, tekst));
      await page.locator('.side-tilbake').click();
    }
  }
  await ordtest(page, d);
});

test('Vårføre is hidden before 1 March and without a verdict, also when a link asks for it', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, '2026-12-31T16:00:00Z', './?modus=varfore');
  await expect(page.locator('.forside .modus button')).toHaveText(['Pudder', 'Blåtur', 'Stormdag']);
  await expect(page.locator('.forside .modus button[aria-pressed="true"]')).toHaveText('Pudder');
  await expect(page.locator('.forside .svar .sjanse-tall')).toBeVisible();
  // From 1 March, and only with a test that came out `lovende` or `bevist`. With no verdict it stays hidden.
  for (const [dag0, na, dom, finnes] of [
    ['2027-02-28', '2027-02-28T12:00:00Z', 'bevist', false],
    ['2027-02-28', '2027-02-28T23:30:00Z', 'lovende', true],       // 1 March in Norway
    ['2027-03-05', '2027-03-05T12:00:00Z', 'lovende', true],
    ['2027-03-05', '2027-03-05T12:00:00Z', 'bevist', true],
    ['2027-03-05', '2027-03-05T12:00:00Z', 'ikke-testet', false],
    ['2027-03-05', '2027-03-05T12:00:00Z', 'ikke-stottet', false],
    ['2027-03-05', '2027-03-05T12:00:00Z', null, false],
    ['2027-09-05', '2027-09-05T12:00:00Z', 'bevist', false],
  ] as const) {
    const flyttet = hentetFor(flytt(medDom(d, dom), dagerFra(d.prognose.dager[0]!, dag0)), na);
    const side = await page.context().newPage();
    await vis(side, vakt, flyttet, na, './?modus=varfore');
    const hvor = `${na}, ${dom}`;
    await expect(side.locator('.forside .modus button', { hasText: 'Vårføre' }), hvor).toHaveCount(finnes ? 1 : 0);
    await expect(side.locator('.forside .modus button[aria-pressed="true"]'), hvor).toHaveText(finnes ? 'Vårføre' : 'Pudder');
    if (finnes) await expect(side.locator('.forside .modus'), hvor).toContainText(dom === 'bevist' ? 'Holder i testene.' : 'Lovende, ikke bevist.');
    await side.close();
  }
});

test('the real output in every mode: order, no percentage, and the map has no number either', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(90_000);
  const d = les('normal');
  const na = '2026-12-31T16:00:00Z';
  await vis(page, vakt, d, na);
  expect(trinnFor(d.meta, 'varsom', new Date(na))).toBe('fersk');
  await visBratte(page);
  for (const modus of ['blatur', 'stormdag', 'pudder'] as const) {
    await velgModus(page, modus);
    const dato = d.prognose.dager[1]!;
    await velgDag(page, d.prognose.dager, dato);
    await sjekkModus(page, d, dato, new Date(na), modus);
    await ordtest(page, d);
  }
  await velgModus(page, 'stormdag');
  await page.getByRole('button', { name: 'Kart', exact: true }).click();
  await expect(page.locator('.kart .maplibregl-marker button[data-type]').first()).toBeAttached();
  await expect(page.locator('.kartspalte .stormdag-linje, .forside .modus .stormdag-linje').first()).toHaveText(STORMDAG);
  await expect(page.locator('.kart')).toContainText('Terrenget viser Pudder');
  const merker = await page.$$eval('.kart .maplibregl-marker button[data-type]', (alle) => alle.map((e) => `${e.getAttribute('aria-label')} ${e.textContent}`));
  expect(merker.filter((m) => /\d\s?%|prosent/.test(m)), 'a Pudder number on a symbol in Stormdag').toEqual([]);
});
