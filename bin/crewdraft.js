#!/usr/bin/env node
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`CrewDraft needs Node 22.13 or newer. You have ${process.versions.node}. Get it at https://nodejs.org`);
  process.exit(1);
}
// `crewdraft scout ... | head` closes the pipe early. That is not an error.
process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});
const { main, UsageError } = await import('../src/cli.js');
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(process.env.DEBUG ? error : `\n${error.message}`);
  if (error instanceof UsageError) console.error('Run crewdraft --help to see what it can do.');
  process.exitCode = 1;
}
