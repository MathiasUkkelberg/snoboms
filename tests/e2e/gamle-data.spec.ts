// SAFETY rule 6 on screen, and the things that go wrong out there: a phone that loses the network, files from two
// runs, garbage from the server, links that are not links.
import type { Page } from '@playwright/test';
import { lister, NODLINJE, NODNUMMER, samletTrinn, svar, trinnFor, type Datasett } from '../../scripts/lib/forventet.ts';
import {
  alderMeta, apneSide, dagknapper, expect, ider, kort, kunMobil, les, lesSide, medMeta, ordtest, server, test, velgDag, vis, visBratte,
  type Sett,
} from './hjelp.ts';

// The alder/ files are made for 12:00Z. The `normal` set was fetched at 15:45Z, so it is read at 16:00Z.
const NA = '2026-12-31T12:00:00Z';
const NA_NORMAL = '2026-12-31T16:00:00Z';
// A pixel has a hue when its channels differ by more than FARGE. A drawing of snow has MYE such pixels, a grey one at most LITE.
const [FARGE, MYE, LITE] = [24, 500, 20];
/** What stands where a level was, once the data are too old. Written out here: it is the safety line itself. */
const GAMMELT_VARSEL = 'Gammelt varsel, les ferskt på varsom.no';
/** The page's own notice. The map, beside the list on a wide screen, has one of its own. */
const melding = (page: Page) => page.locator('.melding:not(.kart .melding)');

/** SAFETY rule 6 on a place page: the notice, greyed and dated numbers, no best day, and an old warning says so. */
async function sjekkSideAlder(page: Page, d: Datasett, na: Date, id: string): Promise<void> {
  const samlet = samletTrinn(d.meta, na);
  const varsom = trinnFor(d.meta, 'varsom', na);
  const sted = d.steder.find((x) => x.id === id)!;
  await apneSide(page, sted);
  const side = page.locator('.stedet');
  if (samlet === 'fersk') await expect(side.locator('.melding')).toHaveCount(0);
  else await expect(side.locator('.melding')).toContainText(samlet === 'gammel' ? /^Gamle data, sist hentet/ : /Dataene er for gamle|Vi har ikke fått hentet ferske data/);
  const les_ = await lesSide(page);
  const fare = d.prognose.steder[id]!.dager.find((x) => x.dato === d.prognose.dager[0])!.fare;
  const niva = ['varslet', 'tendens'].includes(fare.status);
  const hentet = d.varsom.regioner.find((r) => r.id === sted.varsomRegion)?.hentet;
  // Past 30 h a level or tendency is replaced, not just marked.
  const foreldet = varsom === 'skjul' && niva;
  expect(les_.fareStatus === 'foreldet', `${id}: the old level replaced on the page`).toBe(foreldet);
  if (foreldet) expect(les_.tittel, id).toBe(GAMMELT_VARSEL);
  expect(les_.fareTekst.includes('Kan være utdatert.'), `${id}: the badge on the page`).toBe(!foreldet && varsom !== 'fersk' && (!!hentet || niva));
  if (samlet === 'skjul') {
    for (const tall of await side.locator('.sjanse').allInnerTexts()) expect(tall).toContain('Gammelt tall');
    await expect(side.locator('article.side')).toHaveClass(/er-gammel/);
    for (const tekst of await side.locator('.beste p').allInnerTexts()) expect(tekst).toBe('Dataene er for gamle til å peke ut en dag.');
    await expect(side.locator('.beste .sjanse')).toHaveCount(0);
    // A last known value written into a sentence is greyed like the others (the weather figures are the measure).
    const graa = await side.locator('.verdier dd').first().evaluate((e) => getComputedStyle(e).color);
    for (const p of await side.locator('.side-sjanse p', { hasText: '%' }).all()) {
      const { farge, tekst } = await p.evaluate((e) => ({ farge: getComputedStyle(e).color, tekst: e.textContent ?? '' }));
      if (!tekst.includes('Gammelt tall')) expect.soft(farge, `${id}: «${tekst}» on old data is not greyed`).toBe(graa);
    }
  }
  await ordtest(page, d);
  await page.locator('.side-tilbake').click();
}

/** Notice, sentence, order, greying and badges, all as the age of each source demands. */
async function sjekkAlder(page: Page, d: Datasett, na: Date): Promise<void> {
  const samlet = samletTrinn(d.meta, na);
  const varsom = trinnFor(d.meta, 'varsom', na);
  const dato = d.prognose.dager[0]!;
  const l = lister(d, dato, na);

  if (samlet === 'fersk') await expect(melding(page)).toHaveCount(0);
  if (samlet === 'gammel') await expect(melding(page)).toContainText(/^Gamle data, sist hentet .+ kl\. \d\d:\d\d\./);
  if (samlet === 'skjul') {
    await expect(melding(page)).toContainText(/Dataene er for gamle|Vi har ikke fått hentet ferske data/);
    await expect(page.locator('h1')).toHaveText('Dataene er for gamle. Vi peker ikke ut noe sted.');
    await expect(page.locator('section.svar .sjanse')).toHaveCount(0);
  } else {
    const s = svar(d, dato, na);
    if (s) await expect(page.locator('h1')).toHaveText(s.tekst);
  }

  const turer = await kort(page, '#lista');
  expect(ider(turer), 'order').toEqual(ider(l.turer.rangert));
  expect(turer.every((k) => k.gammel === (samlet === 'skjul')), 'greyed exactly when hidden').toBe(true);
  if (samlet === 'skjul') {
    await expect(page.locator('section[aria-labelledby="urangert"]')).toHaveCount(0);
    // Old numbers are still there, but each says that it is old.
    const tall = await page.locator('article .sjanse').allInnerTexts();
    expect(tall.length).toBeGreaterThan(0);
    for (const t of tall) expect(t).toContain('Gammelt tall');
  }
  // A warning that was fetched too long ago says so where its level stands: with the time when there is one. Without a
  // time only a shown level can be out of date, and the line says that the time is unknown. Past 30 h the level or
  // tendency isn't shown at all, and the badge says to read a fresh warning.
  const hentet = (id: string) => d.varsom.regioner.find((r) => r.id === d.steder.find((s) => s.id === id)!.varsomRegion)?.hentet;
  const niva = (id: string) => ['varslet', 'tendens'].includes(d.prognose.steder[id]!.dager.find((x) => x.dato === dato)!.fare.status);
  const foreldet = turer.filter((k) => varsom === 'skjul' && niva(k.id));
  expect(turer.filter((k) => k.fareStatus === 'foreldet').map((k) => k.id), 'old levels replaced').toEqual(foreldet.map((k) => k.id));
  for (const k of foreldet) expect(k.tittel, k.id).toBe(GAMMELT_VARSEL);
  const medTid = turer.filter((k) => hentet(k.id) && !foreldet.includes(k));
  const utenTid = turer.filter((k) => !hentet(k.id) && niva(k.id) && !foreldet.includes(k));
  const utdatert = turer.filter((k) => k.fareTekst.includes('Kan være utdatert.')).map((k) => k.id);
  const ukjent = turer.filter((k) => k.fareTekst.includes('Vet ikke når dette ble hentet. Kan være utdatert.')).map((k) => k.id);
  expect(utdatert, 'badges that say the warning may be out of date')
    .toEqual(varsom === 'fersk' ? [] : turer.filter((k) => medTid.includes(k) || utenTid.includes(k)).map((k) => k.id));
  expect(ukjent, 'badges that say the fetch time is unknown').toEqual(varsom === 'fersk' ? [] : utenTid.map((k) => k.id));
  if (varsom !== 'fersk') expect(utdatert.length + foreldet.length, 'an old warning with no badge saying so').toBeGreaterThan(0);
}

for (const navn of ['meta-11t', 'meta-13t', 'meta-29t', 'meta-31t', 'meta-bare-varsom-11t', 'meta-bare-varsom-13t',
  'meta-bare-varsom-29t', 'meta-bare-varsom-31t', 'meta-varsom-aldri', 'meta-nve-aldri', 'meta-bare-met-og-regobs-31t']) {
  test(`age: ${navn}`, async ({ page, vakt }, info) => {
    kunMobil(info);
    const d = medMeta(les('sikkerhet'), alderMeta(navn));
    await vis(page, vakt, d, NA);
    if (navn === 'meta-bare-met-og-regobs-31t') expect(samletTrinn(d.meta, new Date(NA))).toBe('fersk');
    await sjekkAlder(page, d, new Date(NA));
    await ordtest(page, d);
    if (samletTrinn(d.meta, new Date(NA)) === 'skjul') {
      await expect(page.locator('.neste')).toContainText('Dataene er for gamle til å si noe om dagene framover.');
    }
    await visBratte(page);
    await ordtest(page, d);
    for (const id of ['varslet-2-tur', 'ikke-vurdert-heis', 'varslet-1-bratt']) await sjekkSideAlder(page, d, new Date(NA), id);
  });
}

/** Colours that say something about the snow: the pit's numbers and sum, and the numbers over the bars. */
const TALL = [['.sjakt-tall b', 'color'], ['.sjakt-sum', 'color'], ['.stedet .sp text.sp-verdi', 'fill']] as const;

/** Pixels with a clear hue in a screenshot of each of these. */
async function farger(page: Page, velger: string): Promise<number[]> {
  const ut: number[] = [];
  for (const del of await page.locator(velger).all()) {
    const png = await del.screenshot({ scale: 'css', animations: 'disabled' });
    ut.push(await page.evaluate(async ([b64, grense]) => {
      const bilde = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const lerret = new OffscreenCanvas(bilde.width, bilde.height).getContext('2d')!;
      lerret.drawImage(bilde, 0, 0);
      const d = lerret.getImageData(0, 0, bilde.width, bilde.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > grense) n++;
      }
      return n;
    }, [png.toString('base64'), FARGE] as const));
  }
  return ut;
}

/** A place page and the front page, `timer` after the run: every colour of the numbers, and the hue left in the drawings. */
async function tegningen(page: Page, vakt: Parameters<typeof vis>[1], d: Sett, timer: number) {
  await vis(page, vakt, d, new Date(Date.parse(d.meta.kjort) + timer * 3_600_000).toISOString());
  const forside = await farger(page, '#lista > article svg.sp[role="img"]');
  const dato = d.prognose.dager[0]!;
  const sno = (id: string) => d.profiler?.[id]?.dager.find((x) => x.dato === dato)?.lag?.find((l) => l.type === 'los')?.cm ?? 0;
  const sted = d.steder.filter((s) => s.type !== 'bratt').sort((a, b) => sno(b.id) - sno(a.id))[0]!;
  await apneSide(page, sted);
  await expect(page.locator('.stedet .profil-full')).toHaveCount(1);
  const tall = new Map<string, string[]>();
  for (const [velger, felt] of TALL) {
    tall.set(velger, await page.locator(velger).evaluateAll((alle, f) => alle.map((e) => getComputedStyle(e).getPropertyValue(f)), felt));
  }
  const maal = await page.locator('.stedet .verdier dd').first().evaluate((e) => getComputedStyle(e).color);
  return { sted: sted.id, tall, maal, forside, side: await farger(page, '.stedet .profil-full > svg.sp[role="img"]') };
}

test('31 h old: the numbers in the pit and over the bars are faint, and the drawn snow has no colour', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  const ny = await tegningen(page, vakt, d, 1);
  const annen = await page.context().newPage();
  const gml = await tegningen(annen, vakt, d, 31);
  for (const [velger] of TALL) {
    const [fersk, gammel] = [ny.tall.get(velger)!, gml.tall.get(velger)!];
    expect(fersk.length, `${velger}: nothing to look at when fresh`).toBeGreaterThan(0);
    expect(gammel.length, `${velger}: nothing to look at when old`).toBeGreaterThan(0);
    expect.soft([...new Set(gammel)], `${velger} at 31 h is the faint colour`).toEqual([gml.maal]);
    expect.soft(fersk, `${velger}: faint also when fresh, so this proves nothing`).not.toContain(gml.maal);
  }
  // WebKit ignores a CSS filter on the shapes inside a drawing, so the pixels are what counts.
  expect(ny.side.length, 'the profile on the place page').toBe(1);
  expect(ny.side[0], 'the fresh profile has colour to lose').toBeGreaterThan(MYE);
  expect.soft(gml.side[0], `${gml.sted}: coloured pixels in the profile at 31 h`).toBeLessThanOrEqual(LITE);
  expect(gml.forside.length, 'no profile on the front page to look at').toBeGreaterThan(0);
  expect(Math.max(...ny.forside), 'the fresh front page has colour to lose').toBeGreaterThan(MYE);
  for (const n of gml.forside) expect.soft(n, 'coloured pixels in a profile on the front page at 31 h').toBeLessThanOrEqual(LITE);
});

test('a tab left open turns old, then hides the ranking', async ({ page, vakt }, info) => {
  const bred = info.project.name.endsWith('-1440x900');
  const d = les('normal');
  const kjort = Date.parse(d.meta.kjort);
  const om = (timer: number) => new Date(kjort + timer * 3_600_000);
  await vis(page, vakt, d, om(11.9).toISOString());
  await expect(melding(page)).toHaveCount(0);
  await page.clock.fastForward('12:00');
  await expect(melding(page)).toContainText('Gamle data, sist hentet');
  if (bred) await expect(page.locator('.kart .melding')).toBeVisible();
  await page.clock.fastForward('18:00:00');
  await expect(melding(page)).toContainText('Dataene er for gamle');
  await expect(page.locator('h1')).toHaveText('Dataene er for gamle. Vi peker ikke ut noe sted.');
  await expect(page.locator('article.er-gammel').first()).toBeVisible();
  // The map in the same tab drops its colours too.
  if (bred) await expect(page.locator('.kart')).toHaveAttribute('data-snolag', 'av');
});

test('data from two days ago never pass as today’s', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  const na = new Date(Date.parse(d.meta.kjort) + 48 * 3_600_000);
  await vis(page, vakt, d, na.toISOString());
  await expect(page.locator('h1')).toHaveText('Dataene er for gamle. Vi peker ikke ut noe sted.');
  // Only days from today on can be picked, so no day-old warning stands under today.
  await expect(dagknapper(page)).toHaveCount(7);
  await expect(dagknapper(page).first()).toHaveAccessibleName('I dag 2');
  await velgDag(page, d.prognose.dager.slice(2), d.prognose.dager[2]!);
  for (const k of await kort(page, '#lista')) if (k.fareStatus === 'varslet') expect(k.fareTekst).toContain('Kan være utdatert.');
  await ordtest(page, d);
});

/** Every danger badge on screen that still gives an official level, in words or in the warning scale's colours. */
const nivaPaSiden = (page: Page): Promise<string[]> => page.evaluate(() => {
  // The scale colours are only defined inside a badge (.faremerke).
  const boks = document.body.appendChild(document.createElement('div'));
  boks.className = 'faremerke';
  const prove = boks.appendChild(document.createElement('i'));
  const farger = [1, 2, 3, 4].map((n) => { prove.style.backgroundColor = `var(--eaws-${n})`; return getComputedStyle(prove).backgroundColor; });
  boks.remove();
  if (farger.includes('rgba(0, 0, 0, 0)')) return ['the scale colours are not defined: this check sees nothing'];
  const graa = (e: Element | null): boolean => e !== null && (getComputedStyle(e).filter.includes('grayscale(1)') || graa(e.parentElement));
  const klasser = [...document.querySelectorAll('[class*="fm-niva-"]')].filter((e) => e.getClientRects().length > 0).map((e) => `${e.closest('article')?.id || 'elsewhere'}: ${e.getAttribute('class')}`);
  return [...klasser, ...[...document.querySelectorAll<HTMLElement>('.farefelt')].filter((felt) => felt.getClientRects().length > 0).flatMap((felt) => {
    const hvor = felt.closest('article')?.id || 'answer';
    const tekst = felt.innerText.replace(/\s+/g, ' ');
    const ord = /(Faregrad|Tendens) [1-5]|(^|[^\p{L}])(Liten|Moderat|Betydelig|Meget stor|Stor)(?!\p{L})/u.exec(tekst)?.[0].trim();
    const farge = [...felt.querySelectorAll('*')].some((e) => {
      if (graa(e)) return false;
      const s = getComputedStyle(e);
      const brukt = [s.backgroundColor, ...(['Top', 'Right', 'Bottom', 'Left'] as const).filter((k) => parseFloat(s[`border${k}Width`]) > 0).map((k) => s[`border${k}Color`])];
      return brukt.some((f) => farger.includes(f)) || farger.some((f) => s.backgroundImage.includes(f));
    });
    return [...(ord ? [`${hvor}: «${ord}»`] : []), ...(farge ? [`${hvor}: a scale colour`] : [])];
  })];
});

// A two-day-old "1 Liten" must not read as low danger today.
for (const [fil, gammel] of [['meta-11t', false], ['meta-31t', true], ['meta-bare-varsom-31t', true]] as const) {
  test(`${fil}: ${gammel ? 'no level and no colour on any danger badge' : 'the level and its colour show'}, on cards, place pages and map`, async ({ page, vakt }, info) => {
    kunMobil(info);
    const d = medMeta(les('sikkerhet'), alderMeta(fil));
    await vis(page, vakt, d, NA);
    await visBratte(page);
    const sjekk = async (hvor: string) => {
      const funn = await nivaPaSiden(page);
      // While the data are fresh the same look must find them, or it proves nothing when it finds none.
      if (gammel) expect.soft(funn, hvor).toEqual([]);
      else expect(funn.length, hvor).toBeGreaterThan(0);
      const merker = await page.$$eval('.farefelt', (alle) => alle.filter((f) => f.getClientRects().length).map((f) => f.getAttribute('data-fare')));
      if (gammel) expect.soft(merker.filter((m) => m === 'varslet' || m === 'tendens'), `${hvor}: badges still of a level`).toEqual([]);
      else expect(merker, hvor).not.toContain('foreldet');
      // The way to a fresh warning stays with every badge.
      expect.soft(await page.$$eval('.farefelt', (alle) => alle.filter((f) => f.getClientRects().length && !f.querySelector('a[href^="https://"]')).length), `${hvor}: badges without a link`).toBe(0);
    };
    for (const dato of [d.prognose.dager[0]!, d.prognose.dager[1]!]) {
      await velgDag(page, d.prognose.dager, dato);
      await sjekk(`front page, ${dato}`);
    }
    for (const id of ['varslet-1-tur', 'tendens-1-tur', 'varslet-3-tur', 'varslet-4-tur']) {
      await apneSide(page, d.steder.find((x) => x.id === id)!);
      await sjekk(`page of ${id}`);
      await page.locator('.side-tilbake').click();
    }
    // The map's markers and area names carry the same badge.
    await page.getByRole('button', { name: 'Kart', exact: true }).click();
    await expect(page.locator('.kart .maplibregl-marker button').first()).toBeAttached();
    await page.waitForLoadState('networkidle');
    await sjekk('map');
  });
}

test('when every day in the data has passed, nothing is shown as current', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, '2027-02-01T12:00:00Z');
  await expect(page.locator('h1')).toHaveText('Dataene er for gamle. Vi peker ikke ut noe sted.');
  await expect(page.locator('.dagvelger')).toHaveCount(0);
  await expect(page.locator('article')).toHaveCount(0);
  await ordtest(page, d);
});

test('a phone that goes offline in the middle', async ({ page, vakt, context }) => {
  vakt.tillat.push(/Failed to load resource/, /internet|network|access control/i);
  // The map beside the list (1440 px) may still be loading its worker when the network goes.
  vakt.tillat.push(/Worker failed to load/);
  const d = les('normal');
  const s = await server(page, vakt, d);
  await page.clock.install({ time: new Date(NA_NORMAL) });
  // The network drops while the data is on the way.
  s.svikt = 'nett';
  await page.goto('./');
  await expect(page.getByText('Fikk ikke hentet dataene. Sjekk dekningen og prøv igjen.')).toBeVisible();
  await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toBeVisible();
  await expect(page.locator(NODLINJE)).toBeVisible();
  await expect(page.locator(NODLINJE)).toHaveText(NODNUMMER);
  await ordtest(page, null);
  // Back on the network: the page tries again by itself.
  s.svikt = null;
  // Said again if the page had not started listening yet.
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('.forside')).toBeVisible({ timeout: 500 });
  }).toPass();
  // Gone again: what is loaded keeps working.
  await context.setOffline(true);
  s.svikt = 'nett';
  await velgDag(page, d.prognose.dager, d.prognose.dager[4]!);
  await visBratte(page);
  await expect(page.locator('h1')).toBeVisible();
  // A place page opens without the network, and says what it could not fetch.
  const sted = d.steder.find((x) => x.type === 'tur')!;
  await page.evaluate((id) => { location.hash = id; }, sted.id);
  await expect(page.locator('#side-navn')).toHaveText(sted.navn);
  await expect(page.locator('.stedet .side-fare .farefelt')).toBeVisible();
  await context.setOffline(false);
});

for (const svikt of ['500', 'soppel', 'mangler'] as const) {
  test(`the data can't be read (${svikt}): an explanation, not a blank page`, async ({ page, vakt }, info) => {
    kunMobil(info);
    vakt.tillat.push(/Failed to load resource/);
    const s = await server(page, vakt, les('normal'));
    s.svikt = svikt;
    await page.clock.install({ time: new Date(NA_NORMAL) });
    await page.goto('./');
    await expect(page.getByText('Fikk ikke hentet dataene.')).toBeVisible();
    await expect(page.locator('article')).toHaveCount(0);
    await expect(page.locator(NODLINJE)).toBeVisible();
    await expect(page.locator(NODLINJE)).toHaveText(NODNUMMER);
  });
}

test('files from different runs are not mixed', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  d.varsom.kjort = '2026-12-31T09:00:00Z';
  const s = await server(page, vakt, d);
  await page.clock.install({ time: new Date(NA_NORMAL) });
  await page.goto('./');
  await expect(page.getByText('Dataene henger ikke sammen. Last siden på nytt.')).toBeVisible();
  await expect(page.locator('article')).toHaveCount(0);
  // It asked once more past the browser cache before giving up.
  expect(s.kall.filter((k) => k === 'varsom.json').length).toBe(2);
  await ordtest(page, null);
});

test('strange content in the files can neither make a link to code nor look harmless', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  const sted = d.steder.find((x) => x.type !== 'bratt')!;
  sted.navn = '<img src=x onerror=alert(1)>';
  sted.anlegg = 'javascript:alert(1)';
  sted.kilder = [...(sted.kilder as { hva: string; url: string }[]), { hva: 'navn', url: 'javascript:alert(2)' }];
  // A status the page has never heard of.
  for (const dag of d.prognose.steder[sted.id]!.dager) dag.fare = { ...dag.fare, status: 'ufarlig', niva: 1 };
  await vis(page, vakt, d, NA_NORMAL);
  await apneSide(page, sted);
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
  await page.locator('.side-tilbake').click();
  const k = (await kort(page, 'urangert')).find((x) => x.id === sted.id);
  expect(k?.tittel).toBe('Varselet kunne ikke hentes');
  expect(k?.sjanse).toBeNull();
});

test('one broken file of places does not leave half a page', async ({ page, vakt }, info) => {
  kunMobil(info);
  vakt.tillat.push(/TypeError|Cannot read|undefined is not|null is not/);
  const d = les('normal');
  (d as { steder: unknown }).steder = { ikke: 'en liste' };
  await server(page, vakt, d);
  await page.clock.install({ time: new Date(NA_NORMAL) });
  await page.goto('./');
  await expect(page.getByText('Dataene henger ikke sammen. Last siden på nytt.')).toBeVisible();
});
