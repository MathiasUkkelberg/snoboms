// The signature: a snow pit seen over time. Soft snow stands on the old surface line (fixed scale),
// the old base hangs below it down to the ground (squeezed). The closer the ground, the thinner the cover.
import { useId } from 'preact/hooks';
import type { Dato, Lag } from '../contracts.ts';
import { dagerMellom, dagNavn, datoTall, t, tall, ukedagKort } from '../i18n/index.ts';
import type { StripeData } from './fraPrognose.ts';
import { bandBane, dybde, kolonne, kolonner, KORT, strekk, STRIPE, TAK_CM, uklarhet, yOver, type Kolonne } from './geometri.ts';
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
      <pattern id={`${id}-vindpakket`} width="10" height="6" patternUnits="userSpaceOnUse">
        <path class="sp-tegn-vind" d="M0 1.5h6M5 4.5h6M-5 4.5h6" />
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
  storrelse?: 'stripe' | 'kort';
}

export function Snoprofil({ data, iDag, valgt, storrelse = 'stripe' }: SnoprofilProps) {
  const id = `sp${useId()}`;
  const stor = storrelse === 'kort';
  const mal = stor ? KORT : STRIPE;
  const { dager, sprik } = data;
  const kol = kolonner(mal, dager);
  const b = kolonne(mal, dager.length);
  const valgtNr = dager.findIndex((d) => d.dato === valgt);
  const bunn = mal.flate + mal.ned;
  const dagY = mal.hoyde - (stor ? 17 : 4);

  const v = valgtNr >= 0 ? dager[valgtNr] : undefined;
  const cm = (type: Lag): number => v?.lag?.filter((l) => l.type === type).reduce((s, l) => s + l.cm, 0) ?? 0;
  const vKol = valgtNr >= 0 ? kol[valgtNr] : null;
  const aria = !v?.lag
    ? t('stripe.ariaMangler', { dag: dagNavn(valgt, iDag) })
    : t('stripe.aria', {
        dag: dagNavn(valgt, iDag),
        sale: tall(cm('gammel') + cm('los') + cm('nysno') + cm('vindpakket') + cm('skare')),
        los: tall(cm('los') + cm('nysno')),
        ny: tall(cm('nysno')),
      });

  return (
    <svg class={`sp sp-stor-${storrelse}`} viewBox={`0 0 ${mal.bredde} ${mal.hoyde}`} role="img" aria-label={aria}>
      <defs>
        <Monstre id={id} />
        {(['nysno', 'los', 'gammel'] as const).map((type) => (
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
          const rekke: Lag[] = ['los', 'nysno', 'vindpakket', 'skare'];
          const fra = k.band.filter((x) => rekke.indexOf(x.type) < rekke.indexOf(type)).at(-1)?.til ?? 0;
          return yOver(mal, fra);
        };
        return (
          <g key={start}>
            <Fyll id={id} type="gammel" d={bandBane(mal, del, () => mal.flate, under)} />
            {(['los', 'nysno', 'vindpakket', 'skare'] as const)
              .filter((type) => typer.includes(type))
              .map((type) => (
                <Fyll id={id} type={type} d={bandBane(mal, del, (k) => hoyre(k, type, 'til'), (k) => hoyre(k, type, 'fra'))} />
              ))}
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
        // No blur where the top is cut off or there is nothing on the surface.
        const h = overst && k.topp <= TAK_CM ? uklarhet(fremover, sprik[i]) * (stor ? 9 : 4.5) : 0;
        const y = yOver(mal, k.topp);
        return (
          <g key={d.dato}>
            {/* The upper edge dissolves with uncertainty: colour bleeds up, background bleeds down. */}
            {overst && h > 0 && (
              <>
                <rect x={x0 + mal.skra} y={y - h} width={b - 2 * mal.skra} height={h} fill={`url(#${id}-dis-${overst.type === 'los' ? 'los' : 'nysno'})`} />
                <rect x={x0 + mal.skra} y={y} width={b - 2 * mal.skra} height={Math.min(h, mal.flate - y)} fill={`url(#${id}-bleik)`} />
              </>
            )}
            {/* Forecast days are paler. */}
            {d.prognose && <rect class="sp-prognose" x={x0} y={mal.flate - mal.opp - 12} width={b} height={bunn - mal.flate + mal.opp + 14} />}
            {k.topp > TAK_CM && (
              <>
                <path class="sp-kutt" d={`M${x0 + 3} ${mal.flate - mal.opp + 6}l${(b - 6) / 4} -4l${(b - 6) / 4} 4l${(b - 6) / 4} -4l${(b - 6) / 4} 4`} />
                <text class="sp-verdi" x={x0 + b / 2} y={mal.flate - mal.opp - 2} text-anchor="middle">{tall(k.topp)}</text>
              </>
            )}
            {stor && (
              <>
                {k.topp <= TAK_CM && (
                  <text class="sp-verdi" x={x0 + b / 2} y={y - h - 4} text-anchor="middle">{tall(k.topp)}</text>
                )}
                <text class="sp-dybde" x={x0 + b / 2} y={bunn + 13} text-anchor="middle">{tall(k.topp + k.gammel)}</text>
              </>
            )}
          </g>
        );
      })}

      {!stor && vKol && vKol.topp <= TAK_CM && (
        <text
          class="sp-verdi"
          x={mal.venstre + (valgtNr + 0.5) * b}
          y={yOver(mal, vKol.topp) - uklarhet(dagerMellom(iDag, valgt), sprik[valgtNr]) * 6 - 3}
          text-anchor="middle"
        >
          {t('enhet.cm', { n: tall(vKol.topp) })}
        </text>
      )}

      {dager.map((d, i) => (
        <g key={d.dato} class={i === valgtNr ? 'sp-dag sp-dag-valgt' : 'sp-dag'}>
          <text x={mal.venstre + (i + 0.5) * b} y={dagY} text-anchor="middle">
            {d.dato === iDag ? t('stripe.iDag') : ukedagKort(d.dato)}
          </text>
          {stor && (
            <text class="sp-datotall" x={mal.venstre + (i + 0.5) * b} y={mal.hoyde - 4} text-anchor="middle">{datoTall(d.dato)}</text>
          )}
        </g>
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
