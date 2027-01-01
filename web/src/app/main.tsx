import { render } from 'preact';
import { brukSprak } from '../i18n/index.ts';
import { Sprakvelger } from '../stil/komponenter/Sprak.tsx';
import '../stil/index.css';
import './side.css';
import { App } from './App.tsx';

// The parts of index.html that no component draws.
brukSprak();
render(<Sprakvelger />, document.getElementById('sprak')!);

const rot = document.getElementById('app')!;
// The text that stood there while the script was on its way.
rot.textContent = '';
render(<App kildeRot={document.getElementById('kilder')!} />, rot);
