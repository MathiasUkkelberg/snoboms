import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import { t } from '../i18n/index.ts';
import { Monstre } from './Snoprofil.tsx';
import './snoprofil.css';

/** Only the layers the current data can show. `alle` adds wind slab and crust, which arrive with profil/<id>.json. */
export function Tegnforklaring({ alle = false }: { alle?: boolean }) {
  const id = `tf${useId()}`;
  const typer = alle ? (['nysno', 'los', 'vindpakket', 'skare', 'gammel'] as const) : (['nysno', 'los', 'gammel'] as const);
  const rute = (barn: ComponentChildren) => (
    <svg class="sp sp-rute" viewBox="0 0 24 16" aria-hidden="true">{barn}</svg>
  );
  return (
    <figure class="sp-forklaring">
      <figcaption>{t('stripe.forklaring')}</figcaption>
      <svg width="0" height="0" aria-hidden="true" class="sp">
        <defs><Monstre id={id} /></defs>
      </svg>
      <ul>
        {typer.map((type) => (
          <li key={type}>
            {rute(
              <>
                <rect class={`sp-lag sp-${type}`} width="24" height="16" />
                {type === 'skare' ? <path class="sp-skarestrek" d="M0 8H24" /> : <rect width="24" height="16" fill={`url(#${id}-${type})`} />}
              </>,
            )}
            {t(`stripe.${type}`)}
          </li>
        ))}
        <li>{rute(<path class="sp-bakke" d="M0 8L4 10L8 8L12 11L16 8L20 10L24 8" />)}{t('stripe.bakke')}</li>
        <li>
          {rute(
            <>
              <rect class="sp-lag sp-los" y="8" width="24" height="8" />
              <rect class="sp-lag sp-los" y="5" width="24" height="3" opacity=".55" />
              <rect class="sp-lag sp-los" y="2" width="24" height="3" opacity=".25" />
            </>,
          )}
          {t('stripe.uklar')}
        </li>
        {alle && <li>{rute(<path class="sp-ukjent" d="M0 8H24" />)}{t('stripe.ukjentKant')}</li>}
        <li class="sp-mangler">{rute(<><rect x="2" y="2" width="20" height="12" /><text x="12" y="12" text-anchor="middle">?</text></>)}{t('stripe.mangler')}</li>
      </ul>
      <p>{t('stripe.tallene')}</p>
    </figure>
  );
}
