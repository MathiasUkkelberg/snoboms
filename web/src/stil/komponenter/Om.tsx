// "Om og sikkerhet": everything under the page's own h1. How the number is made, what it can't do, the avalanche rules as
// docs/SAFETY.md has them, 112, and every credit from CREDITS.md. Starts at h2; the page owns the h1, the way back and the focus.
import { TREFFER_VI } from '../../app/url.ts';
import { t, type Nokkel } from '../../i18n/index.ts';
import { FastLinje } from './Smatt.tsx';

const GRENSER: Nokkel[] = [
  'om.grenser.skred', 'om.grenser.fram', 'treff.ukjent.utvalg', 'om.grenser.region', 'treff.ukjent.henget', 'om.grenser.rute',
  'treff.ukjent.vaer', 'om.grenser.le', 'om.grenser.modus',
];
const FARE: Nokkel[] = ['om.skred.grad12', 'om.skred.grad3', 'om.skred.grad45', 'om.skred.uten', 'om.skred.tendens'];

const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';
const NLOD = 'https://data.norge.no/nlod/no/2.0';
const OSM = 'https://www.openstreetmap.org/copyright';
/** Each credit with the links that go with it. The link texts are addresses, the same in both languages. */
const KILDER: [Nokkel, ...[string, string][]][] = [
  ['om.kilde.nve', ['data.norge.no/nlod', NLOD]],
  ['om.kilde.ecmwf', ['ecmwf.int', 'https://www.ecmwf.int/en/forecasts/datasets/open-data'], ['CC BY 4.0', CC_BY]],
  ['om.kilde.met', ['met.no', 'https://www.met.no/'], ['CC BY 4.0', CC_BY]],
  ['om.kilde.varsom', ['varsom.no', 'https://www.varsom.no/']],
  ['om.kilde.regobs', ['regobs.no', 'https://www.regobs.no/'], ['nve.no', 'https://www.nve.no/om-nve/apne-data-og-api-fra-nve/']],
  ['om.kilde.kartverket', ['kartverket.no', 'https://www.kartverket.no/'], ['CC BY 4.0', CC_BY]],
  ['om.kilde.bratthet', ['nve.no', 'https://www.nve.no/']],
  ['om.kilde.copernicus', ['dataspace.copernicus.eu',
    'https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM']],
  ['om.kilde.copernicusAnsvar'],
  ['om.kilde.osm', ['openstreetmap.org/copyright', OSM]],
  ['om.kilde.valhalla', ['github.com/valhalla', 'https://github.com/valhalla/valhalla']],
  ['om.kilde.nvdb', ['data.norge.no/nlod', 'https://data.norge.no/nlod/en/2.0']],
  ['om.kilde.miljodir', ['data.norge.no/nlod', NLOD]],
  ['om.kilde.hensyn'],
  ['om.kilde.sverige'],
  ['om.kilde.forbud', ['naturvardsverket.se',
    'https://geodata.naturvardsverket.se/nedladdning/naturvardsregistret/Naturvardsregistret_beskrivning_av_oppna_data.pdf']],
  ['om.kilde.skog', ['CC BY 4.0', CC_BY]],
  ['om.kilde.wikidata', ['wikidata.org', 'https://www.wikidata.org/']],
  ['om.kilde.skrift', ['github.com/Omnibus-Type/Archivo', 'https://github.com/Omnibus-Type/Archivo']],
  ['om.kilde.sider'],
];

export function Om() {
  return (
    <div class="om">
      <p class="om-kort">{t('om.kort')}</p>
      <section>
        <h2>{t('om.virker.overskrift')}</h2>
        <p>{t('om.virker.tall')}</p>
        <p>{t('om.virker.data')}</p>
        <p>{t('om.virker.sno')}</p>
        <p>{t('om.virker.rang')}</p>
      </section>
      <section>
        <h2>{t('om.grenser.overskrift')}</h2>
        <ul>{GRENSER.map((nokkel) => <li key={nokkel}>{t(nokkel)}</li>)}</ul>
        <p><a class="om-lenke" href={`#${TREFFER_VI}`}>{t('om.treffer')}</a></p>
      </section>
      <section>
        <h2>{t('om.skred.overskrift')}</h2>
        <FastLinje />
        <p>{t('om.skred.varsom')}</p>
        <p><strong>{t('om.skred.ikkeVurdert')}</strong></p>
        <p>{t('om.skred.sverige')}<a class="om-lenke" href="https://lavinprognoser.se/">lavinprognoser.se</a>.</p>
        <p>{t('om.skred.liste')}</p>
        <ul>{FARE.map((nokkel) => <li key={nokkel}>{t(nokkel)}</li>)}</ul>
        <p>{t('om.skred.vent')}</p>
        <p>{t('om.skred.gammel')}</p>
        <p>{t('om.skred.ruter')}</p>
      </section>
      <section>
        <h2>{t('om.nod.overskrift')}</h2>
        <p class="om-nod">{t('om.nod.tekst')}</p>
      </section>
      <section>
        <h2>{t('om.natur.overskrift')}</h2>
        <p>{t('om.natur.tekst')}</p>
      </section>
      <section>
        <h2>{t('om.kilder.overskrift')}</h2>
        <p>{t('om.kilder.egne')}</p>
        <ul class="om-kilder">
          {KILDER.map(([nokkel, ...lenker]) => (
            <li key={nokkel}>
              {t(nokkel)}
              {lenker.map(([navn, url]) => <a key={url} class="om-lenke" href={url}>{navn}</a>)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
