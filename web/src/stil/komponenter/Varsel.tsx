// The warning exactly as published. Every quoted string stands alone in an element with data-sitat="varsom",
// so check:ord can prove it equals the text in varsom.json. We never rephrase or translate it: English is Varsom's own.
import { RETNINGER, type Himmelretning, type Hoydeband, type VarsomDag, type VarsomProblem } from '../../contracts.ts';
import { t, type Nokkel } from '../../i18n/index.ts';
import { varselTekst } from './Sprak.tsx';

type Norsk = 'nb' | undefined;                                  // set when the quote is Norwegian on an English page
const Sitat = ({ tekst, som: Tag = 'p', klasse, lang }: { tekst: string; som?: 'p' | 'span' | 'li' | 'h4'; klasse?: string; lang: Norsk }) => (
  <Tag class={klasse} lang={lang} data-sitat="varsom">{tekst}</Tag>
);

/** A compass rose: filled wedges are the exposed aspects. Neutral ink, never the official colours. */
export function Rose({ retninger }: { retninger: Himmelretning[] }) {
  const punkt = (grader: number, r: number) => {
    const a = ((grader - 90) * Math.PI) / 180;
    return `${(24 + r * Math.cos(a)).toFixed(1)} ${(30 + r * Math.sin(a)).toFixed(1)}`;
  };
  const liste = retninger.map((r) => t(`retning.${r}`)).join(', ');
  return (
    <svg class="rose" viewBox="0 0 48 52" role="img" aria-label={t('varsel.roseAria', { liste })}>
      {RETNINGER.map((r, i) => (
        <path
          key={r}
          class={retninger.includes(r) ? 'rose-pa' : 'rose-av'}
          d={`M24 30L${punkt(i * 45 - 22.5, 17)}A17 17 0 0 1 ${punkt(i * 45 + 22.5, 17)}Z`}
        />
      ))}
      <text x="24" y="9" text-anchor="middle">N</text>
    </svg>
  );
}

function hoydeTekst(h: Hoydeband): string {
  if (h.type === 'over') return t('varsel.over', { fra: h.fra });
  if (h.type === 'under') return t('varsel.under', { til: h.til });
  if (h.type === 'mellom') return t('varsel.mellom', { fra: h.fra, til: h.til });
  return t('varsel.overOgUnder', { over: h.over, under: h.under });
}

function Problem({ p, lang }: { p: VarsomProblem; lang: Norsk }) {
  const felt = ['arsak', 'sannsynlighet', 'utloser', 'storrelse', 'utbredelse'] as const;
  return (
    <li class="problem">
      <Sitat som="h4" tekst={p.type} lang={lang} />
      <div class="problem-hvor">
        {p.himmelretninger ? <Rose retninger={p.himmelretninger} /> : null}
        <div>
          <p>
            <b>{t('varsel.himmelretninger')}: </b>
            {p.himmelretninger ? p.himmelretninger.map((r) => t(`retning.${r}`)).join(', ') : t('varsel.ikkeOppgitt')}
          </p>
          <p><b>{t('varsel.hoyde')}: </b>{p.hoyde ? hoydeTekst(p.hoyde) : t('varsel.ikkeOppgitt')}</p>
        </div>
      </div>
      <dl>
        {felt.map((f) => (
          <div key={f}>
            <dt>{t(`varsel.${f}` as Nokkel)}</dt>
            {p[f] === null ? <dd>{t('varsel.ikkeOppgitt')}</dd> : <dd lang={lang} data-sitat="varsom">{p[f]}</dd>}
          </div>
        ))}
      </dl>
    </li>
  );
}

export function Varsel({ dag }: { dag: VarsomDag | null }) {
  const { v, lang } = varselTekst(dag);
  if (!v) return <p class="varsel-ingen">{t('varsel.ingenTekst')}</p>;
  return (
    <div class="varsel">
      {lang && <p class="paa-norsk">{t('sprak.varselNorsk')}</p>}
      {v.nodvarsel && (
        <div class="varsel-nod">
          <h4>{t('varsel.nodvarsel')}</h4>
          <Sitat tekst={v.nodvarsel} lang={lang} />
        </div>
      )}
      {v.nivaNavn && <Sitat klasse="varsel-niva" tekst={v.nivaNavn} lang={lang} />}
      <Sitat klasse="varsel-hoved" tekst={v.hovedbudskap} lang={lang} />
      {v.problemer.length > 0 && (
        <>
          <h4>{t('varsel.problemer')}</h4>
          <ul class="problemer">{v.problemer.map((p, i) => <Problem key={i} p={p} lang={lang} />)}</ul>
        </>
      )}
      {v.rad.length > 0 && (
        <>
          <h4>{t('varsel.rad')}</h4>
          <ul>{v.rad.map((r) => <Sitat key={r} som="li" tekst={r} lang={lang} />)}</ul>
        </>
      )}
      <p class="fm-linje">{t('varsel.sitert')}</p>
    </div>
  );
}
