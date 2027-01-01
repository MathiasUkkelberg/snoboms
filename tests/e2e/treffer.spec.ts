// "Treffer vi?" (spec phase-3 WP9): filled, nearly empty and empty, in both languages, on a 320 px screen, with the sentence of
// criterion 7 word for word, and no more claims on the front page than before the page came. The misses, the forecast hits and
// their numbers here are made up: they show the states.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { FAST } from '../../scripts/lib/forventet.ts';
import type { Treff } from '../../web/src/contracts.ts';
import { expect, kunMobil, les, ordtest, overflyt, server, test, velgDag, vis, type Sett } from './hjelp.ts';

const NA = '2026-12-31T16:00:00Z';
// Written out here, not read from the texts: this is the sentence the page must carry.
const SKREDFARE = {
  nb: 'Dette måler om snøen var god. Det sier ingenting om skredfare.',
  en: 'This measures whether the snow was good. It says nothing about avalanche danger.',
};
const SPRAK = ['nb', 'en'] as const;
const DOMORD = {
  nb: { bevist: 'Holder i testene', lovende: 'Lovende, ikke bevist', 'ikke-stottet': 'Testen støtter det ikke', 'ikke-testet': 'Ikke testet' },
  en: { bevist: 'Holds up in the tests', lovende: 'Promising, not proven', 'ikke-stottet': "The test doesn't support it", 'ikke-testet': 'Not tested' },
};
// With a hit rate on the page that speaks to it, "not tested" would be wrong: the claim reads as not decided yet.
const IKKE_AVGJORT = { nb: 'Ikke avgjort', en: 'Not decided yet' };
const HAR_TREFFANDEL = ['varsler-fram', 'denne-vinteren'];
const lenke = (n: number) => `https://www.regobs.no/Registration/${n}`;
const treffet = (d: Sett): Treff => d.treff as unknown as Treff;
const BOM: Treff['bom'] = [
  { dato: '2026-12-30', varsletDato: '2026-12-28', sted: 'Kyrkjetaket', sagt: 82, fore: 1, forklaring: null, lenke: lenke(475001) },
  { dato: '2026-12-29', varsletDato: '2026-12-29', sted: 'Østre Blåbærhøa med et svært langt syntetisk navn', sagt: 28, fore: 5, forklaring: null, lenke: lenke(475002) },
  { dato: '2026-12-28', varsletDato: '2026-12-27', sted: 'Nord-Gudbrandsdalen', sagt: 71, fore: 2, forklaring: { nb: 'Oppdiktet forklaring.', en: null }, lenke: lenke(475003) },
];
const rad = (dagerFrem: number, n: number, andelRett: number | null, losSnoAvvikCm: number | null, losSnoDager: number) =>
  ({ dagerFrem, n, andelRett, losSnoAvvikCm, losSnoDager });

const full = (d: Sett): Sett => ({
  ...d, treff: { ...treffet(d), varsler: [rad(0, 212, 68, null, 40), rad(1, 190, 66, 2.1, 39), rad(3, 141, 61, 4.7, 37), rad(8, 49, null, null, 6)], bom: BOM },
});
const tom = (d: Sett): Sett => ({ ...d, treff: { ...treffet(d), bakprove: [], regioner: [], varsler: [], bom: [], pastander: [] } });

/** A link of its own, straight to the page. */
async function aapne(page: Page, vakt: Parameters<typeof server>[1], data: Sett, sprak: 'nb' | 'en', na = NA) {
  const s = await server(page, vakt, data);
  await page.clock.install({ time: new Date(na) });
  await page.goto(`./${sprak === 'en' ? '?lang=en' : ''}#treffer-vi`);
  await expect(page.locator('.tekstside .tv')).toBeVisible();
  await page.waitForLoadState('networkidle');
  return s;
}

async function alltid(page: Page, data: Sett, sprak: 'nb' | 'en'): Promise<void> {
  await expect(page.locator('#side-navn')).toHaveText(sprak === 'nb' ? 'Treffer vi?' : 'Do we get it right?');
  await expect(page.locator('#side-navn')).toBeFocused();
  await expect(page).toHaveTitle(sprak === 'nb' ? /^Treffer vi\? · / : /^Do we get it right\? · /);
  await expect(page.locator('.tv-skredfare')).toHaveText(SKREDFARE[sprak]);
  await expect(page.locator('.tv-skredfare')).toBeVisible();
  await expect(page.locator('.forside')).toBeHidden();
  if (sprak === 'nb') await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toHaveText(FAST);
  else await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toBeVisible();
  await ordtest(page, data);
}
const aapneAlt = (page: Page) => page.$$eval('.tv details', (alle) => alle.forEach((d) => { (d as HTMLDetailsElement).open = true; }));

for (const sprak of SPRAK) {
  test(`filled: the numbers, the misses with their links and a word for every verdict (${sprak})`, async ({ page, vakt }) => {
    const d = full(les('normal'));
    await aapne(page, vakt, d, sprak);
    await alltid(page, d, sprak);
    const side = page.locator('.tv');
    const ventet = sprak === 'nb'
      ? ['Av tallene vi faktisk har vist samme dag, traff 68 av 100 (212 vurderinger).', 'Av tallene vi viste dagen før, traff 66 av 100 (190 vurderinger).',
        'Traff 61 av 100 ganger (141 vurderinger).', 'skilte 2,1 cm', 'Treff: for lite data, 49 av 50 vurderinger.', 'for lite data, 6 av 7 dager']
      : ['Of the numbers we actually showed on the day, 68 in 100 were right (212 ratings).', 'Of the numbers we showed the day before, 66 in 100 were right (190 ratings).',
        'Right 61 times in 100 (141 ratings).', 'differed by 2.1 cm', 'Hits: not enough data, 49 of 50 ratings.', 'not enough data, 6 of 7 days'];
    for (const tekst of ventet) await expect(side).toContainText(tekst);

    // The misses, newest first as in the file, each with its own observation.
    await expect(side.locator('ol.tv-liste > li h3')).toHaveText(BOM.map((b) => b.sted));
    expect(await side.locator('a.tv-lenke').evaluateAll((a) => a.map((x) => x.getAttribute('href')))).toEqual(BOM.map((b) => b.lenke));

    // Every claim of the file, with its verdict in words and its own text.
    const { pastander, bakprove } = treffet(d);
    expect(pastander.length).toBeGreaterThanOrEqual(8);
    const rader = side.locator('.tv-pastand');
    await expect(rader).toHaveCount(pastander.length);
    for (const [i, p] of pastander.entries()) {
      const ord = p.dom === 'ikke-testet' && HAR_TREFFANDEL.includes(p.id) ? IKKE_AVGJORT[sprak] : DOMORD[sprak][p.dom];
      await expect(rader.nth(i).locator('.tv-dom'), p.id).toHaveText(ord);
      await expect(rader.nth(i)).toContainText(p.tekst[sprak]!);
      await expect(rader.nth(i).locator('h3'), p.id).toHaveCount(1);
    }
    // The set has both kinds, or the labels above proved nothing.
    expect(pastander.filter((p) => p.dom === 'ikke-testet' && HAR_TREFFANDEL.includes(p.id)).length).toBeGreaterThan(0);
    // The back-test has its numbers written out, not only drawn.
    await expect(side.locator('.tv-fold')).toHaveCount(bakprove.length);
    await expect(side.locator('.tv-band').first()).toContainText(/\d\s?%/);
  });

  test(`nearly empty and empty: every part says what it waits for, and shows no hit rate (${sprak})`, async ({ page, vakt }) => {
    const d = les('normal');
    // The recorded run: one rating, so there is nothing to give a number for.
    expect(treffet(d).varsler.every((v) => v.andelRett === null && v.n < 50)).toBe(true);
    const s = await aapne(page, vakt, d, sprak);
    await alltid(page, d, sprak);
    const side = page.locator('.tv');
    for (const tekst of sprak === 'nb'
      ? ['Hvor godt varslene for dagene framover treffer, vet vi ikke ennå.', 'For lite data ennå. Så langt: 1 av 50 vurderinger (samme dag).', 'Ingen klare bommer i det vi har sjekket så langt.']
      : ["How well the forecasts for the days ahead hold up, we don't know yet.", 'Not enough data yet. So far: 1 of 50 ratings (same day).', 'No clear misses in what we have checked so far.']) {
      await expect(side).toContainText(tekst);
    }
    await aapneAlt(page);
    await expect(side.locator('.tv-dom', { hasText: IKKE_AVGJORT[sprak] })).toHaveCount(0);
    await expect(side).not.toContainText(/Traff \d+ av 100|Right \d+ times|traff \d+ av|\d+ in 100 were right/);

    s.data = tom(d);
    await page.reload();
    await expect(page.locator('.tekstside .tv')).toBeVisible();
    await alltid(page, s.data, sprak);
    await expect(side.locator('.tv-tom')).toHaveText(sprak === 'nb'
      ? ['Ingen tester å vise akkurat nå.', 'For lite data ennå. Vi viser ikke noe tall før 50 vurderinger er sjekket.', 'Ingen vurderinger å sjekke mot ennå.', 'Ingen region har nok vurderinger ennå.', 'Ingen påstander er vurdert ennå.']
      : ['No tests to show right now.', 'Not enough data yet. We show no number until 50 ratings have been checked.', 'No ratings to check against yet.', 'No region has enough ratings yet.', 'No claims have been judged yet.']);
    await expect(side.locator('.tv-pastand, .tv-band, a.tv-lenke')).toHaveCount(0);
  });

  test(`320 px, also with 200 % text: nothing sticks out, full or nearly empty (${sprak})`, async ({ page, vakt }, info) => {
    kunMobil(info);
    if (process.env.CI) test.setTimeout(60_000);   // three loads at two text sizes, on a shared runner
    await page.setViewportSize({ width: 320, height: 640 });
    const d = full(les('normal'));
    const s = await aapne(page, vakt, d, sprak);
    for (const data of [d, les('normal'), tom(les('normal'))]) {
      s.data = data;
      await page.reload();
      await expect(page.locator('.tekstside .tv')).toBeVisible();
      await aapneAlt(page);
      for (const storrelse of ['100%', '200%']) {
        await page.addStyleTag({ content: `html{font-size:${storrelse}}` });
        const ute = await page.evaluate(() => Array.from(document.querySelectorAll('.tekstside *'))
          .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5 && !e.closest('svg, .tv-spor'))
          .slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.getAttribute('class')} in .${e.parentElement?.getAttribute('class')}`));
        expect(await overflyt(page), `${storrelse}: ${ute.join(', ')}`).toBeLessThanOrEqual(0);
        expect(ute, storrelse).toEqual([]);
      }
    }
  });
}

// Full, nearly empty (what readers see the first weeks) and empty, whose dashed boxes are drawn only there.
for (const tema of ['light', 'dark'] as const) {
  for (const sprak of SPRAK) {
    test(`no serious accessibility problems on the page, ${tema}, ${sprak}`, async ({ page, vakt }) => {
      await page.emulateMedia({ colorScheme: tema });
      const sett = { full: full(les('normal')), 'nearly empty': les('normal'), empty: tom(les('normal')) };
      const s = await aapne(page, vakt, sett.full, sprak);
      for (const [navn, data] of Object.entries(sett)) {
        s.data = data;
        await page.reload();
        await expect(page.locator('.tekstside .tv')).toBeVisible();
        await aapneAlt(page);
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target.join(' ')})`), navn).toEqual([]);
      }
    });
  }
}

test('both links open it, and back returns to the front page', async ({ page, vakt }) => {
  const d = les('normal');
  await vis(page, vakt, d, NA);
  for (const [velger, lukk] of [
    ['.forside .treff-lenke a', () => page.locator('.side-tilbake').click()],
    ['footer .treff-lenke a', () => page.goBack()],
  ] as const) {
    await page.locator(velger).click();
    await expect(page).toHaveURL(/#treffer-vi$/);
    await expect(page.locator('#side-navn')).toBeFocused();
    await alltid(page, d, 'nb');
    await lukk();
    await expect(page.locator('.tekstside')).toHaveCount(0);
    await expect(page.locator('.forside')).toBeVisible();
    await expect(page).not.toHaveURL(/#/);
  }
});

test('old data, a phone that loses the network, a broken file and a tampered link', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  // Loaded, then no network: the page opens from what is there.
  const s = await vis(page, vakt, d, NA);
  s.svikt = 'nett';
  await page.locator('.forside .treff-lenke a').click();
  await alltid(page, d, 'nb');
  await page.locator('.side-tilbake').click();
  s.svikt = null;

  // 31 hours later it still opens, says the data are old and ranks nothing.
  await page.clock.setFixedTime(new Date('2027-01-01T22:45:00Z'));
  await page.goto('./#treffer-vi');
  await page.reload();
  await expect(page.locator('.tekstside .tv')).toBeVisible();
  await expect(page.locator('.tekstside')).toContainText('Gamle data, sist hentet');
  await expect(page.locator('.tekstside .sjanse-tall, .tekstside article.kort')).toHaveCount(0);

  // A treff.json that can't be drawn takes neither the front page nor the way back with it.
  vakt.tillat.push(/TypeError|is not|undefined/);
  s.data = { ...d, treff: { ...treffet(d), bakprove: null as never } };
  await page.reload();
  await expect(page.locator('.tekstside #side-navn')).toBeVisible();
  await expect(page.locator('.tekstside .tv')).toHaveCount(0);
  await page.locator('.side-tilbake').click();
  await expect(page.locator('.forside')).toBeVisible();

  s.data = d;
  for (const hale of ['#Treffer-vi', '#treffer-vi%C3%A6', '#treffer-vi/..', '#Om', '#om%C3%A6', '#om/..']) {
    await page.goto(`./?dag=nei${hale}`);
    await page.reload();
    await expect(page.locator('.forside'), hale).toBeVisible();
    await expect(page.locator('.tekstside'), hale).toHaveCount(0);
  }
});

// Before this page came (b1e37a2) the front page held the winter's claim at the list, the forecast claim under a day ahead, and
// one paragraph under "Dette vet vi ikke ennå": two claim paragraphs on today, three on a day ahead.
const FOR_SIDEN = { iDag: 2, fram: 3 };

test('the front page repeats no more claims than before the page came', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  const tell = () => page.$$eval('.forside p', (alle, tekster) => {
    const en = (s: string) => s.replace(/\s+/g, ' ').trim();
    return {
      avsnitt: alle.filter((p) => p.matches('.forbehold, .ubevist p') || tekster.some((t) => en(p.textContent ?? '').includes(en(t.nb)))).length,
      andre: tekster.filter((t) => !['forer-tall', 'varsler-fram', 'denne-vinteren'].includes(t.id)
        && alle.some((p) => en(p.textContent ?? '').includes(en(t.nb)))).map((t) => t.id),
    };
  }, treffet(d).pastander.map((p) => ({ id: p.id, nb: p.tekst.nb })));

  // At 17:00 in Norway the page starts on tomorrow: today is chosen by hand.
  await velgDag(page, d.prognose.dager, d.prognose.dager[0]!);
  const iDag = await tell();
  expect(iDag.andre).toEqual([]);
  expect(iDag.avsnitt, 'claim paragraphs on today').toBeGreaterThan(0);
  expect(iDag.avsnitt, 'claim paragraphs on today').toBeLessThanOrEqual(FOR_SIDEN.iDag);
  await velgDag(page, d.prognose.dager, d.prognose.dager[2]!);
  const fram = await tell();
  expect(fram.andre).toEqual([]);
  expect(fram.avsnitt, 'claim paragraphs on a day ahead').toBeLessThanOrEqual(FOR_SIDEN.fram);
});
