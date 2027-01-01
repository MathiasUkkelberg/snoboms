import { expect, test } from 'vitest';
import { lesValg, medHusket } from './url.ts';

test('the address is read against a list of what exists', () => {
  expect(lesValg('?dag=helg&vis=kart&modus=blatur&kjoretid=3&type=heis')).toEqual({
    dag: 'helg', vis: 'kart', modus: 'blatur', filter: { kjoretid: 3, type: 'heis' },
  });
  // Steep lines are never switched on by a link.
  expect(lesValg('?type=bratt&kjoretid=4&vis=alt').filter).toEqual({ kjoretid: null, type: null });
  expect(lesValg('?vis=alt&kjoretid=1e0')).toMatchObject({ vis: 'liste', filter: { kjoretid: null } });
});

test('what is remembered counts only for a visit whose address says nothing', () => {
  expect(medHusket('', '', 'modus=blatur&kjoretid=2')).toBe('?modus=blatur&kjoretid=2');
  for (const [sok, hash] of [['?dag=helg', ''], ['?kjoretid=1', ''], ['', '#gjevilvasskammen']]) {
    expect(medHusket(sok!, hash!, 'modus=blatur')).toBeNull();
  }
  for (const tomt of [null, '', 'dag=2027-01-01', 'modus=<script>']) expect(medHusket('', '', tomt)).toBeNull();
});
