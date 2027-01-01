// The word test itself (spec §9).
import { describe, expect, test } from 'vitest';
import { forbudteOrd, FORBUDT, navneunntak, sjekkTekster } from '../../scripts/lib/ord.ts';
import type { Tekstbit } from '../../scripts/lib/ord.ts';
import tillatt from '../../scripts/ord-tillatt.json' with { type: 'json' };

const bit = (tekst: string, o: Partial<Tekstbit> = {}): Tekstbit => ({ tekst, nokkel: null, sitat: false, hvor: 'x', ...o });

describe('word test', () => {
  test.each(FORBUDT)('%s is caught', (ord) => expect(forbudteOrd(`Her er det ${ord.toUpperCase()} i dag`)).toContain(ord));

  test('inside longer words, and written with a separate ring over the a', () => {
    expect(forbudteOrd('Værvarselet er usikkert')).toEqual(['sikker']);
    expect(forbudteOrd('GRØNT \n LYS')).toEqual(['grønt lys']);
    expect(forbudteOrd('Unsafe')).toEqual(['safe']);
  });

  test('snow talk passes', () => expect(forbudteOrd('25 cm løssnø, lite vind. Gå i skogen.')).toEqual([]));

  const linje = tillatt['sikkerhet.fast'][0];

  test('the rule 10 line is allowed only under its own key and only word for word', () => {
    expect(sjekkTekster([bit(linje, { nokkel: 'sikkerhet.fast' })], tillatt)).toEqual([]);
    expect(sjekkTekster([bit(linje)], tillatt)).toHaveLength(1);
    expect(sjekkTekster([bit(linje, { nokkel: 'side.ingress' })], tillatt)).toHaveLength(1);
    expect(sjekkTekster([bit(`${linje} Trygt!`, { nokkel: 'sikkerhet.fast' })], tillatt)).toHaveLength(1);
  });

  test('a quote is exempt only when it is in varsom.json', () => {
    const sitat = bit('Stabile forhold.', { sitat: true });
    expect(sjekkTekster([sitat], tillatt, new Set(['Stabile forhold.']))).toEqual([]);
    expect(sjekkTekster([sitat], tillatt)).toHaveLength(1);
    expect(sjekkTekster([bit('Noe annet', { sitat: true })], tillatt)).toHaveLength(1);
  });
});

describe('place names', () => {
  const navn = navneunntak([{ navn: 'Getryggen' }, { navn: 'Trygg tur' }, { navn: 'Trollheimen' }, { navn: '✓' }]);
  const funn = (tekst: string) => sjekkTekster([bit(tekst)], tillatt, new Set(), navn);

  test('a name that holds a forbidden string inside a word passes, alone and in the text about the place', () => {
    expect(navn).toEqual(['Getryggen']);
    expect(funn('Getryggen')).toEqual([]);
    expect(funn('Getryggen (1382 moh.) er en mye brukt topptur.')).toEqual([]);
  });

  test('the rule is as strict for everything else', () => {
    for (const tekst of ['Getryggen er trygg', 'Getryggen-turen er trygg', 'Tryggen', 'Getryggens side', 'Storgetryggen', 'getryggen', 'Trygg tur', '✓']) {
      expect(funn(tekst), tekst).toHaveLength(1);
    }
    expect(sjekkTekster([bit('Getryggen')], tillatt)).toHaveLength(1);       // no list of places, no exception
  });

  test('the id of the place is its name too, but only in the field `id`', () => {
    const id = (tekst: string, felt?: string) => sjekkTekster([bit(tekst, { felt })], tillatt, new Set(), navn);
    expect(id('getryggen', 'id')).toEqual([]);
    expect(id('getryggen-toppen', 'id')).toEqual([]);
    expect(id('getryggen-trygg', 'id')).toHaveLength(1);
    expect(id('getryggen', 'omtale')).toHaveLength(1);
  });
});
