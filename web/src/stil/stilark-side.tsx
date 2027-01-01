// Style sheet sections for phase 2b: the full profile, modes and filters, the place page and "Neste 3–6 dager".
import { useState } from 'preact/hooks';
import type { Fare, Modus } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { FullProfil } from '../snoprofil/FullProfil.tsx';
import { Dagvelger } from './komponenter/Smatt.tsx';
import { NesteDager } from './komponenter/NesteDager.tsx';
import { Stedskort, type Region } from './komponenter/Stedskort.tsx';
import { BesteDag, Observasjoner, Stedsside } from './komponenter/Stedsside.tsx';
import { Svar } from './komponenter/Svar.tsx';
import { Filtre, Modusvelger, TomtFilter, type Filter } from './komponenter/Valg.tsx';
import { DAGER, dag, FULLE, I_DAG, OBS, OMRADER, prognose, PROFILER, sted, uten, VARSEL, varslet } from './eksempler.ts';
import { Del, Prove } from './stilark-del.tsx';

const TID = '2026-12-31T15:00:00Z';
const region = (id: number, niva: 1 | 2 | 3 | 4): Region => ({
  id, navn: 'Eksempelregion', type: 'A', hentet: TID,
  dager: DAGER.map((dato, i) => ({ ...VARSEL, dato, fare: (i < 3 ? { ...varslet(niva), region: id } : { ...uten('ikke-vurdert'), region: id }) as Fare })),
});
const REGIONER = [region(9000, 2), region(9100, 4), region(9200, 3)];
const rader = PROFILER.dump.dager.map((d) => [d.sale!, d.losSno!, d.nysno24!] as [number, number, number]);
const fremover = (i: number) => ({ dato: DAGER[i]!, fare: i < 3 ? varslet(2) : uten('ikke-vurdert') });
const PROGNOSE = { ...prognose(rader, fremover), besteDag: DAGER[4]! };
const VAT_SKOG = { ...prognose(rader, (i) => ({ ...fremover(i), ventSkog: 'regn-pa-sno' })), besteDag: null };
const STED = sted('eks-1', 'Eksempeltinden', 'tur', {
  ferje: true, hensyn: [{ tekst: { nb: 'Eksempeltekst: villreinområde. Hold god avstand til dyrene.', en: null }, url: 'https://www.villrein.no/' }],
});

export function Sidedeler() {
  const [modus, velgModus] = useState<Modus>('stormdag');
  const [filter, velgFilter] = useState<Filter>({ kjoretid: 1, type: 'heis' });
  const [dato, velg] = useState(DAGER[2]!);
  const [helg, settHelg] = useState(true);
  return (
    <>
      <Del id="full" navn="Snøprofil: full (stedssida)">
        {/* The page's own heading stands over the profile. */}
        <h3>{t('profil.overskrift')}</h3>
        <Prove navn="Dump og vind"><FullProfil profil={FULLE.storm} iDag={I_DAG} valgt={DAGER[2]!} /></Prove>
        <Prove navn="Regn, så skare, så nysnø"><FullProfil profil={FULLE.regn} iDag={I_DAG} valgt={I_DAG} /></Prove>
        <Prove navn="Dypt, kuttet"><FullProfil profil={FULLE.dyp} iDag={I_DAG} valgt={DAGER[1]!} /></Prove>
        <Prove navn="Hull, og prognose uten spenn"><FullProfil profil={FULLE.hull} iDag={I_DAG} valgt={DAGER[2]!} /></Prove>
        <Prove navn="Gamle data"><FullProfil profil={FULLE.storm} iDag={I_DAG} valgt={I_DAG} gammel /></Prove>
        <Prove navn="Laster"><FullProfil profil={undefined} iDag={I_DAG} valgt={I_DAG} /></Prove>
        <Prove navn="Mangler"><FullProfil profil={null} iDag={I_DAG} valgt={I_DAG} /></Prove>
      </Del>

      <Del id="modus" navn="Modus og filtre">
        <Prove navn="Modusvelger"><Modusvelger valgt={modus} velg={velgModus} iDag={I_DAG} /></Prove>
        {(['lovende', 'bevist', 'ikke-testet'] as const).map((dom) => (
          <Prove key={dom} navn={`I mars, vårføre med dommen ${dom}`}>
            <Modusvelger valgt={dom === 'ikke-testet' ? 'pudder' : 'varfore'} velg={() => {}} iDag="2027-03-01" pastander={[{ id: 'varfore', dom, tekst: { nb: '', en: null } }]} />
          </Prove>
        ))}
        <Prove navn="Svaret i en annen modus">
          <Svar dato={I_DAG} iDag={I_DAG} modus="blatur" topp={{ sted: STED, dag: dag(0) as never, regionType: 'A' }} />
        </Prove>
        <Prove navn="Ingen passer"><Svar dato={DAGER[1]!} iDag={I_DAG} modus="blatur" topp={null} grunn="ingen-passer" /></Prove>
        <Prove navn="Kort i Stormdag">
          <Stedskort sted={STED} prognose={PROGNOSE} dato={I_DAG} iDag={I_DAG} region={REGIONER[0]!} varsom="fersk" modus="stormdag" side />
        </Prove>
        <Prove navn="Stormdag, regn på snø i skogen: svaret">
          <Svar dato={I_DAG} iDag={I_DAG} modus="stormdag" topp={{ sted: STED, dag: dag(0, { ventSkog: 'regn-pa-sno' }) as never, regionType: 'A' }} />
        </Prove>
        <Prove navn="Stormdag, regn på snø i skogen: kortet">
          <Stedskort sted={STED} prognose={VAT_SKOG} dato={I_DAG} iDag={I_DAG} region={REGIONER[0]!} varsom="fersk" modus="stormdag" side />
        </Prove>
        <Prove navn="Stormdag, regn på snø i skogen: stedssida">
          <Stedsside sted={STED} prognose={VAT_SKOG} dato={I_DAG} iDag={I_DAG} region={REGIONER[0]!} varsom="fersk" modus="stormdag" profil={null} observasjoner={[]} />
        </Prove>
        <Prove navn="Kort i Helga">
          <Stedskort sted={STED} prognose={PROGNOSE} dato={DAGER[2]!} iDag={I_DAG} region={REGIONER[0]!} varsom="fersk" helg side />
        </Prove>
        <Prove navn="Dagvelger med Helga">
          <Dagvelger dager={DAGER} valgt={dato} iDag={I_DAG} velg={(d) => { settHelg(false); velg(d); }} helg={{ valgt: helg, velg: () => settHelg(true) }} />
        </Prove>
        <Prove navn="Filtre"><Filtre filter={filter} endre={velgFilter} /></Prove>
        <Prove navn="Filteret gir ingenting"><TomtFilter filter={filter} endre={velgFilter} /></Prove>
        <Prove navn="Bare kjøretid"><TomtFilter filter={{ kjoretid: 2, type: null }} endre={() => {}} /></Prove>
      </Del>

      <Del id="side" navn="Stedssida">
        <Prove navn="Hele sida">
          <Stedsside
            sted={STED} prognose={PROGNOSE} dato={dato} iDag={I_DAG} region={REGIONER[0]!} varsom="fersk" hentet={TID}
            profil={FULLE.storm} observasjoner={OBS} velg={velg} tilbake={() => {}}
          />
        </Prove>
      </Del>

      <Del id="deler" navn="Stedssida: delene">
        <Prove navn="Ingen dag peker seg ut">
          <BesteDag sted={STED} prognose={{ ...PROGNOSE, besteDag: null }} iDag={I_DAG} region={REGIONER[0]!} varsom="fersk" />
        </Prove>
        <Prove navn="Beste dag, gamle data">
          <BesteDag sted={STED} prognose={PROGNOSE} iDag={I_DAG} region={REGIONER[0]!} varsom="skjul" skjult />
        </Prove>
        <Prove navn="Ingen observasjoner"><Observasjoner observasjoner={[]} stedId="eks-1" /></Prove>
        <Prove navn="Regobs nede"><Observasjoner observasjoner={null} stedId="eks-1" /></Prove>
        <Prove navn="Faregrad 4: stedssida">
          <Stedsside
            sted={STED} dato={I_DAG} iDag={I_DAG} region={REGIONER[1]!} varsom="fersk" profil={null} observasjoner={undefined}
            prognose={prognose(rader, () => ({ fare: varslet(4), rangering: { rangert: false, hvorforIkke: 'faregrad' } }) as never)}
          />
        </Prove>
      </Del>

      <Del id="neste" navn="Neste 3–6 dager">
        <Prove navn="Bedre, verre (faregrad 4), Sverige, hull (faregrad 3)">
          <NesteDager omrader={OMRADER} iDag={I_DAG} regioner={REGIONER} varsom="fersk" />
        </Prove>
        <Prove navn="Gamle varsel"><NesteDager omrader={OMRADER.slice(0, 1)} iDag={I_DAG} regioner={REGIONER} varsom="gammel" /></Prove>
        <Prove navn="Gamle data"><NesteDager omrader={OMRADER} iDag={I_DAG} regioner={REGIONER} varsom="skjul" skjult /></Prove>
        <Prove navn="Kunne ikke hentes"><NesteDager omrader={null} iDag={I_DAG} regioner={REGIONER} varsom="fersk" /></Prove>
      </Del>
    </>
  );
}
