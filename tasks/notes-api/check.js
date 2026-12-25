import { fromProbe } from '../../src/tryout/tasks.js';

const CHECKS = [
  'creates a note',
  'says where the new note is',
  'reads and lists notes',
  'changes only what was sent',
  'the id cannot be changed',
  'refuses a missing or wrong title',
  'refuses broken JSON',
  'unknown notes and pages give 404',
  'wrong method gives 405 and lists the right ones',
  'every error has the same shape',
  'deletes a note once',
  'long lists come in pages',
  'refuses a huge request',
  'keeps running after bad requests',
];

export default async ({ probe }) => fromProbe(CHECKS, (await probe('probe.js', [], { timeout: 40_000 })).data);
