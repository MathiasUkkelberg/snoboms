// The frame of a section and of one example on the style sheet page.
import type { ComponentChildren } from 'preact';

const bare = new URLSearchParams(location.search).get('bare');

export function Del({ id, navn, children }: { id: string; navn: string; children: ComponentChildren }) {
  if (bare && !bare.split(',').includes(id)) return null;
  return (
    <section class="del" id={id}>
      <h2 class="del-navn">{navn}</h2>
      {children}
    </section>
  );
}
export const Prove = ({ navn, children }: { navn: string; children: ComponentChildren }) => (
  <div class="prove">
    <p class="prove-navn">{navn}</p>
    {children}
  </div>
);
