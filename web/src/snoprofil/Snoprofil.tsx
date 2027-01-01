// The signature: a snow pit seen over time. Soft snow stands on the old surface line (fixed scale),
// the old base hangs below it down to the ground (squeezed). The closer the ground, the thinner the cover.
import { useId } from 'preact/hooks';
import type { Dato, Lag } from '../contracts.ts';
import { dagerMellom, dagNavn, datoTall, t, tall, ukedagKort } from '../i18n/index.ts';
import type { StripeData } from './fraPrognose.ts';
import {
  bandBane, dybde, FULL, kolonne, kolonner, KORT, rekkefolge, spennOver, strekk, STRIPE, TAK_CM, uklarhet, yOver, type Kolonne,
} from './geometri.ts';
import './snoprofil.css';

type Flate = Lag;

/** Textures borrowed from the snow pit notebook: + new snow, dots for soft, strata for the old base. */
export function Monstre({ id }: { id: string }) {
  return (
    <>
      <pattern id={`${id}-nysno`} width="8" height="8" patternUnits="userSpaceOnUse">
        <path class="sp-tegn-nysno" d="M2 .5v3M.5 2h3M6 4.5v3M4.5 6h3" />
      </pattern>
      <pattern id={`${id}-los`} width="7" height="7" patternUnits="userSpaceOnUse">
        <circle class="sp-tegn-los" cx="1.8" cy="1.8" r="1" />
        <circle class="sp-tegn-los" cx="5.3" cy="5.3" r="1" />
      </pattern>
      <pattern id={`${id}-gammel`} width="12" height="4" patternUnits="userSpaceOnUse">
        <path class="sp-tegn-gammel" d="M0 2h8" />
      </pattern>
      <pattern id={`${id}-vindpakket`} width="6" height="6" patternUnits="userSpaceOnUse">
        <path class="sp-tegn-vind" d="M0 6L6 0M-1.5 1.5L1.5 -1.5M4.5 7.5L7.5 4.5" />
      </pattern>
      <pattern id={`${id}-skare`} width="6" height="6" patternUnits="userSpaceOnUse">
        <circle class="sp-tegn-skare" cx="3" cy="3" r="1.8" />
      </pattern>
    </>
  );
}

function Fyll({ d, type, id }: { d: string; type: Flate; id: string }) {
  return (
    <>
      <path class={`sp-lag sp-${type}`} d={d} />
      <path d={d} fill={`url(#${id}-${type})`} />
    </>
  );
}

export interface SnoprofilProps {
  data: StripeData;
  iDag: Dato;
  valgt: Dato;
  /** stripe: in the list. kort: in the opened card. full: the place page, 15 days from profil/<id>.json. */
  storrelse?: 'stripe' | 'kort' | 'full';
  /** Full size only: a tap on a column. The keyboard goes through FullProfil's slider. */
  velg?: (dato: Dato) => void;
}

export function Snoprofil({ data, iDag, valgt, storrelse = 'stripe', velg }: SnoprofilProps) {
  const id = `sp${useId()}`;
  const full = storrelse === 'full';
  const stor = storrelse !== 'stripe';
  const mal = full ? FULL : stor ? KORT : STRIPE;
  const { dager, sprik } = data;
  const kol = kolonner(mal, dager);
  const rekke = rekkefolge(dager);
  const forsteVarsel = dager.findIndex((d) => d.prognose);
  const idagNr = dager.findIndex((d) => d.dato === iDag);
  const b = kolonne(mal, dager.length);
  const valgtNr = dager.findIndex((d) => d.dato === valgt);
  const bunn = mal.flate + mal.ned;
  const dagY = mal.hoyde - (stor ? 17 : 4);

  const v = valgtNr >= 0 ? dager[valgtNr] : undefined;
  const cm = (type: Lag): number => v?.lag?.filter((l) => l.type === type).reduce((s, l) => s + l.cm, 0) ?? 0;
  const vKol = valgtNr >= 0 ? kol[valgtNr] : null;
  const verdier = {
    dag: dagNavn(valgt, iDag),
    sale: tall(cm('gammel') + cm('los') + cm('nysno') + cm('vindpakket') + cm('skare')),
    los: tall(cm('los') + cm('nysno')),
    ny: tall(cm('nysno')),
  };
  const periode = full && dager.length > 0
    ? { n: dager.length, fra: dagNavn(dager[0]!.dato, iDag), til: dagNavn(dager.at(-1)!.dato, iDag) }
    : null;
  const aria = periode
    ? t(v?.lag ? 'profil.aria' : 'profil.ariaMangler', { ...verdier, ...periode })
    : t(v?.lag ? 'stripe.aria' : 'stripe.ariaMangler', verdier);

  return (
    <svg class={`sp sp-stor-${storrelse}`} viewBox={`0 0 ${mal.bredde} ${mal.hoyde}`} role="img" aria-label={aria}>
      <defs>
        <Monstre id={id} />
        {(['nysno', 'los', 'vindpakket', 'skare', 'gammel'] as const).map((type) => (
          <linearGradient id={`${id}-dis-${type}`} x1="0" y1="0" x2="0" y2="1">
            <stop class={`sp-stopp-${type}`} offset="0" stop-opacity="0" />
            <stop class={`sp-stopp-${type}`} offset="1" stop-opacity=".6" />
          </linearGradient>
        ))}
        <linearGradient id={`${id}-bleik`} x1="0" y1="0" x2="0" y2="1">
          <stop class="sp-stopp-bunn" offset="0" stop-opacity=".4" />
          <stop class="sp-stopp-bunn" offset="1" stop-opacity="0" />
        </linearGradient>
      </defs>

      {valgtNr >= 0 && (
        <rect class="sp-valgt" x="0" y="0" width={b} height={mal.hoyde} style={{ transform: `translateX(${mal.venstre + valgtNr * b}px)` }} />
      )}

      {/* The ruler: every 20 cm above the old surface. */}
      {[20, 40].map((c) => (
        <g key={c}>
          <path class="sp-linje" d={`M${mal.venstre} ${yOver(mal, c)}H${mal.bredde}`} />
          {(stor || c === 40) && (
            <text class="sp-mal" x={mal.venstre - 3} y={yOver(mal, c) + 3} text-anchor="end">{c}</text>
          )}
        </g>
      ))}
      <text class="sp-mal" x={mal.venstre - 3} y={mal.flate + 3} text-anchor="end">0</text>

      {strekk(kol).map(({ start, del }) => {
        const under = (k: Kolonne) => mal.flate + dybde(mal, k.gammel);
        const typer = [...new Set(del.flatMap((k) => k.band.map((x) => x.type)))];
        const lag = (k: Kolonne, type: Lag) => k.band.find((x) => x.type === type);
        // A layer that is absent on a day collapses to zero height where it would have been.
        const hoyre = (k: Kolonne, type: Lag, side: 'fra' | 'til') => {
          const funn = lag(k, type);
          if (funn) return yOver(mal, funn[side]);
          const under_ = rekke.slice(0, rekke.indexOf(type as (typeof rekke)[number]));
          const fra = Math.max(0, ...k.band.filter((x) => under_.includes(x.type)).map((x) => x.til));
          return yOver(mal, fra);
        };
        return (
          <g key={start}>
            <Fyll id={id} type="gammel" d={bandBane(mal, del, () => mal.flate, under)} />
            {rekke
              .filter((type) => typer.includes(type))
              .map((type) => (
                <Fyll id={id} type={type} d={bandBane(mal, del, (k) => hoyre(k, type, 'til'), (k) => hoyre(k, type, 'fra'))} />
              ))}
            {/* A crust is a centimetre or so: too thin for a texture, so it is a line with a weight of its own. */}
            {del.map((k) => {
              const s = lag(k, 'skare');
              return s && <path key={k.x0} class="sp-skarestrek" d={`M${k.x0 + mal.skra} ${yOver(mal, s.til)}H${k.x1 - mal.skra}`} />;
            })}
            <path class="sp-bakke" d={bunnBane(del, under)} />
          </g>
        );
      })}

      <path class="sp-flate" d={`M${mal.venstre} ${mal.flate}H${mal.bredde}`} />

      {dager.map((d, i) => {
        const k = kol[i];
        const x0 = mal.venstre + i * b;
        const fremover = dagerMellom(iDag, d.dato);
        if (!k) {
          return (
            <g key={d.dato} class="sp-mangler">
              <rect x={x0 + 4} y={yOver(mal, 30)} width={b - 8} height={bunn - yOver(mal, 30)} />
              <text x={x0 + b / 2} y={mal.flate - 2} text-anchor="middle">?</text>
            </g>
          );
        }
        const overst = k.band.at(-1);
        const y = yOver(mal, k.topp);
        // The blur above and below the drawn top: from `spenn` when the profile has it, else from lead time and spread.
        let opp = 0;
        let ned = 0;
        if (d.spenn) {
          const s = spennOver(d.spenn, k.gammel, k.topp);
          opp = y - yOver(mal, s.hoy);
          ned = yOver(mal, s.lav) - y;
        } else if (!full && overst) {
          opp = ned = uklarhet(fremover, sprik[i]) * (stor ? 9 : 4.5);
        }
        // No blur where the top is cut off.
        if (k.topp > TAK_CM) opp = ned = 0;
        // In the full profile the columns are narrow: the haze runs unbroken from day to day.
        const side = full ? 0 : mal.skra;
        // A forecast without a range must not look as sharp as a day that has passed.
        const ukjent = full && d.prognose && !d.spenn;
        return (
          <g key={d.dato}>
            {/* The upper edge dissolves with uncertainty: colour bleeds up, background bleeds down. */}
            {opp > 0 && (
              <rect class="sp-dis" x={x0 + side} y={y - opp} width={b - 2 * side} height={opp} fill={`url(#${id}-dis-${overst?.type ?? 'nysno'})`} />
            )}
            {ned > 0 && y < mal.flate && (
              <rect class="sp-dis" x={x0 + side} y={y} width={b - 2 * side} height={Math.min(ned, mal.flate - y)} fill={`url(#${id}-bleik)`} />
            )}
            {/* Forecast days are paler. */}
            {d.prognose && <rect class="sp-prognose" x={x0} y={mal.flate - mal.opp - 12} width={b} height={bunn - mal.flate + mal.opp + 14} />}
            {ukjent && <path class="sp-ukjent" d={`M${x0 + 2} ${y - 1}H${x0 + b - 2}`} />}
            {k.topp > TAK_CM && (
              <>
                <path class="sp-kutt" d={`M${x0 + 3} ${mal.flate - mal.opp + 6}l${(b - 6) / 4} -4l${(b - 6) / 4} 4l${(b - 6) / 4} -4l${(b - 6) / 4} 4`} />
                <text class="sp-verdi" x={x0 + b / 2} y={mal.flate - mal.opp - 2} text-anchor="middle">{tall(k.los)}</text>
              </>
            )}
            {stor && (
              <>
                {k.topp <= TAK_CM && (
                  <text class="sp-verdi" x={x0 + b / 2} y={y - opp - 4} text-anchor="middle">{tall(k.los)}</text>
                )}
                <text class="sp-dybde" x={x0 + b / 2} y={bunn + 13} text-anchor="middle">{tall(k.topp + k.gammel)}</text>
              </>
            )}
          </g>
        );
      })}

      {/* Full size: what has happened, today, and what is forecast. */}
      {full && (
        <g class="sp-tid">
          {idagNr >= 0 && <rect class="sp-idag" x={mal.venstre + idagNr * b} y="16" width={b} height={mal.hoyde - 16} />}
          {forsteVarsel > 0 && <path class="sp-skille" d={`M${mal.venstre + forsteVarsel * b} 4V${mal.hoyde}`} />}
          {forsteVarsel > 0 && <text x={mal.venstre + forsteVarsel * b + 4} y="11">{t('profil.prognose')}</text>}
          {idagNr > 0 && <text x={mal.venstre + (forsteVarsel > 0 ? forsteVarsel : idagNr) * b - 4} y="11" text-anchor="end">{t('profil.hittil')}</text>}
        </g>
      )}

      {!stor && vKol && vKol.topp <= TAK_CM && (
        <text
          class="sp-verdi"
          x={mal.venstre + (valgtNr + 0.5) * b}
          y={yOver(mal, vKol.topp) - uklarhet(dagerMellom(iDag, valgt), sprik[valgtNr]) * 6 - 3}
          text-anchor="middle"
        >
          {t('enhet.cm', { n: tall(vKol.los) })}
        </text>
      )}

      {dager.map((d, i) => (
        <g key={d.dato} class={i === valgtNr ? 'sp-dag sp-dag-valgt' : 'sp-dag'}>
          <text class={d.dato === iDag ? 'sp-idagnavn' : undefined} x={mal.venstre + (i + 0.5) * b} y={dagY} text-anchor="middle">
            {d.dato === iDag ? t('stripe.iDag') : ukedagKort(d.dato)}
          </text>
          {stor && (
            <text class="sp-datotall" x={mal.venstre + (i + 0.5) * b} y={mal.hoyde - 4} text-anchor="middle">{datoTall(d.dato)}</text>
          )}
        </g>
      ))}

      {velg && dager.map((d, i) => (
        <rect key={d.dato} class="sp-trykk" data-dato={d.dato} x={mal.venstre + i * b} y="0" width={b} height={mal.hoyde} onClick={() => velg(d.dato)} />
      ))}
    </svg>
  );
}

/** The ground: a rough line under the base. */
function bunnBane(del: Kolonne[], under: (k: Kolonne) => number): string {
  const punkter: string[] = [];
  for (const k of del) {
    const steg = (k.x1 - k.x0) / 4;
    const y = under(k) + 1;
    [0, 1.6, 0.4, 2, 0].forEach((d, i) => punkter.push(`${(k.x0 + i * steg).toFixed(1)},${(y + d).toFixed(1)}`));
  }
  return `M${punkter.join('L')}`;
}
