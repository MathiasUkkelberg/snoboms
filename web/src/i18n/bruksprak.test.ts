import { Window } from 'happy-dom';
import { afterEach, expect, test } from 'vitest';
import tillatt from '../../../scripts/ord-tillatt.json';
import { brukSprak, settSprak } from './index.ts';

afterEach(() => settSprak('nb'));

const HTML = `<html lang="nb"><head><meta name="description" content="Norsk"><title>Snøboms</title></head><body>
<header><p data-t="app.navn">Snøboms</p><p data-t="app.utprove">Under utprøving</p></header>
<footer><p data-tekst="sikkerhet.fast">Les varselet på <a href="https://www.varsom.no/">varsom.no</a> og vurder selv.</p>
<p data-tekst="sikkerhet.nodnummer">Nødnummer: 112</p></footer></body></html>`;
const side = (): Document => {
  const dok = new Window().document as unknown as Document;
  dok.write(HTML);
  return dok;
};

test('Norwegian leaves the built page as it is', () => {
  const dok = side();
  const for_ = dok.body.innerHTML;
  brukSprak(dok);
  expect(dok.body.innerHTML).toBe(for_);
});

test('English: the static parts change, the approved rule 10 line is exact and keeps its link', () => {
  settSprak('en');
  const dok = side();
  brukSprak(dok);
  expect(dok.documentElement.lang).toBe('en');
  const linje = dok.querySelector('[data-tekst="sikkerhet.fast"]')!;
  expect((tillatt as unknown as Record<string, string[]>)['sikkerhet.fast']).toContain(linje.textContent);
  expect(linje.querySelector('a')!.getAttribute('href')).toBe('https://www.varsom.no/');
  expect(dok.querySelector('[data-tekst="sikkerhet.nodnummer"]')!.textContent).toBe('Emergency number: 112');
  expect(dok.querySelector('[data-t="app.utprove"]')!.textContent).toBe('Still on trial');
  expect(dok.querySelector('meta[name="description"]')!.getAttribute('content')).toContain('central Norway');
});
