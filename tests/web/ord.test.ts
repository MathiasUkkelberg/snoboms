// The word test itself (spec §9).
import { describe, expect, test } from 'vitest';
import { forbudteOrd, FORBUDT, sjekkTekster } from '../../scripts/lib/ord.ts';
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
