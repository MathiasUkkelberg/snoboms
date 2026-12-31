// Generates schema/kontrakt.schema.json from web/src/contracts.ts. `--sjekk` only compares.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const rot = fileURLToPath(new URL('..', import.meta.url));
export const SCHEMAFIL = `${rot}schema/kontrakt.schema.json`;

export function lagSchema() {
  const schema = createGenerator({
    path: `${rot}web/src/contracts.ts`,
    type: '*',
    expose: 'export',
    jsDoc: 'extended',
    additionalProperties: false,
    skipTypeCheck: true, // tsc is its own gate
  }).createSchema('*');
  return `${JSON.stringify(schema, null, 1)}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ny = lagSchema();
  if (process.argv.includes('--sjekk')) {
    if (readFileSync(SCHEMAFIL, 'utf8') !== ny) {
      console.error('schema/kontrakt.schema.json is out of date: run npm run schema');
      process.exit(1);
    }
  } else {
    writeFileSync(SCHEMAFIL, ny);
    console.log(`wrote ${SCHEMAFIL}`);
  }
}
