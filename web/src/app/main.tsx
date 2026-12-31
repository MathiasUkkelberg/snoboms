import { render } from 'preact';
import '../stil/index.css';
import './side.css';
import { App } from './App.tsx';

const rot = document.getElementById('app')!;
// The text that stood there while the script was on its way.
rot.textContent = '';
render(<App kildeRot={document.getElementById('kilder')!} />, rot);
