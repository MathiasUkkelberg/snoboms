// "Neste 3–6 dager": one entry per area, with its direction, the weather behind it, and the best day when it may be shown.
import { SVERIGE, type Dato, type Fare, type Ferskhet, type Omrade, type VarsomFil } from '../../contracts.ts';
import { dagerMellom, dagNavn, t, tall, ukedagKort } from '../../i18n/index.ts';
import { dagerIHorisonten, omradeFakta, omradeVent, omradeVentDag, retningTekst } from '../../i18n/omrade.ts';
import { Farefelt } from './Faremerke.tsx';
import { FastLinje } from './Smatt.tsx';

const SVENSK: Fare = { status: 'utenfor-norge', niva: null, region: null, publisert: null, lenke: 'https://lavinprognoser.se/' };
const storForbokstav = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface NesteDagerProps {
  /** omrader.json. undefined = loading, null = could not be fetched. */
  omrader: Omrade[] | null | undefined;
  iDag: Dato;
  regioner: VarsomFil['regioner'];
  varsom: Ferskhet;
  skjult?: boolean;
  /** The warnings are over 30 h old: no danger level. Follows `varsom` when not given. */
  foreldet?: boolean;
}

/** The official danger for an area on a day. A region we don't have counts as "could not be fetched". */
function omradeFare(region: number, dato: Dato, regioner: VarsomFil['regioner']) {
  if (region === SVERIGE) return { fare: SVENSK, type: null, hentet: null };
  const r = regioner.find((x) => x.id === region);
  const fare: Fare = r?.dager.find((d) => d.dato === dato)?.fare
    ?? { status: 'mangler', niva: null, region, publisert: null, lenke: 'https://www.varsom.no/' };
  return { fare, type: r?.type ?? null, hentet: r?.hentet ?? null };
}

/** New snow day by day: bars in the snow colour, cm written over them. "?" where we have no number. */
function Nysnostripe({ omrade, iDag }: { omrade: Omrade; iDag: Dato }) {
  const dager = dagerIHorisonten(omrade, iDag);
  const tak = Math.max(20, ...dager.map((d) => d.nysno ?? 0));
  return (
    <figure class="nysno-stripe">
      <figcaption class="liten">{t('neste.stripe')}</figcaption>
      <ol>
        {dager.map((d) => (
          <li key={d.dato}>
            <span class="ns-tall">{d.nysno === null ? '?' : tall(d.nysno)}</span>
            <span class="ns-sokle"><span class="ns-soyle" style={{ height: `${((d.nysno ?? 0) / tak) * 100}%` }} /></span>
            <span class="ns-dag">{ukedagKort(d.dato)}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function OmradeKort({ o, iDag, regioner, varsom, foreldet }: { o: Omrade } & Pick<NesteDagerProps, 'iDag' | 'regioner' | 'varsom' | 'foreldet'>) {
  const bd = o.besteDag !== null && o.besteDag >= iDag ? o.besteDag : null;
  const paBeste = bd === null ? null : omradeFare(o.region, bd, regioner);
  // A best day at level or tendency 4–5, or without a fetched warning, is not pointed out.
  const vises = paBeste !== null && paBeste.fare.status !== 'mangler' && (paBeste.fare.niva ?? 0) < 4;
  // Every entry carries a danger badge: for the best day when it is shown, else for today.
  const dato = vises ? bd! : iDag;
  const navn = o.region === SVERIGE ? t('neste.sverige') : o.navn;
  // The official danger of a day, with that day's rule 5 sentence. Always through Farefelt, which also says when no warning is coming.
  // SAFETY rule 3: today's badge stands in a 3-6 day outlook, so it says which days it does not cover.
  const ingenSenere = dato === iDag && (omradeVent(o, iDag)?.dato ?? iDag) === iDag
    && dagerIHorisonten(o, iDag).every((d) => d.dato === iDag || omradeFare(o.region, d.dato, regioner).fare.niva === null);
  const faredel = (d: Dato) => {
    const { fare, type, hentet } = omradeFare(o.region, d, regioner);
    return (
      <>
        <p class="liten omrade-faredag">{`${t('fare.overskrift')} ${dagNavn(d, iDag)}`}</p>
        <Farefelt
          fare={fare} vent={omradeVentDag(o, d)} regionType={type} dagerFrem={dagerMellom(iDag, d)} dagNavn={dagNavn(d, iDag)}
          gammeltFra={varsom === 'fersk' || o.region === SVERIGE ? null : (hentet ?? true)} foreldet={foreldet}
        />
        {d === iDag && <p class="liten omrade-senere">{t(ingenSenere ? 'neste.fareSenere' : 'neste.fareBareIDag')}</p>}
      </>
    );
  };
  // Level 3 and up, and rule 5, come before anything about the snow, as on the place cards.
  const forst = (omradeFare(o.region, dato, regioner).fare.niva ?? 0) >= 3 || omradeVentDag(o, dato) !== null;
  const varselDag = omradeVent(o, iDag)?.dato;
  return (
    <li class="omrade" data-region={o.region}>
      <header class="omrade-hode">
        <h3>{navn}</h3>
        <span class="liten">{t('neste.antall', { n: o.antall })}</span>
      </header>
      {forst && faredel(dato)}
      {varselDag !== undefined && varselDag !== dato && faredel(varselDag)}
      <p class="omrade-retning">{retningTekst(o)}</p>
      <ul class="omrade-fakta">{omradeFakta(o, iDag).map((s) => <li key={s}>{s}</li>)}</ul>
      <Nysnostripe omrade={o} iDag={iDag} />
      {vises && <p class="beste-dag">{storForbokstav(t('beste.peker', { dag: dagNavn(bd!, iDag) }))}</p>}
      {o.besteDag === null && <p class="omrade-ingen">{t('beste.ingen')}</p>}
      {!forst && faredel(dato)}
    </li>
  );
}

export function NesteDager({ omrader, iDag, regioner, varsom, skjult = false, foreldet = varsom === 'skjul' }: NesteDagerProps) {
  const ramme = (tekst: string) => (
    <section class="neste">
      <h2>{t('neste.overskrift')}</h2>
      <p>{tekst}</p>
    </section>
  );
  if (skjult) return ramme(t('neste.gammel'));
  if (omrader === undefined) return ramme(t('neste.laster'));
  if (omrader === null || omrader.length === 0) return ramme(t('neste.mangler'));
  // By direction, then name. Never by a shown chance.
  const orden = { bedre: 0, likt: 1, verre: 2 } as const;
  const liste = [...omrader].sort((a, b) => (a.retning ? orden[a.retning] : 3) - (b.retning ? orden[b.retning] : 3) || a.navn.localeCompare(b.navn, 'nb'));
  return (
    <section class="neste">
      <h2>{t('neste.overskrift')}</h2>
      <p class="liten">{t('neste.forklaring')}</p>
      <ul class="omrader">{liste.map((o) => <OmradeKort key={o.region} o={o} iDag={iDag} regioner={regioner} varsom={varsom} foreldet={foreldet} />)}</ul>
      <FastLinje />
    </section>
  );
}
