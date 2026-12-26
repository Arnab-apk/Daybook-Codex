// What you can type after a slash in the control room. Most of it is also on
// a key. This is for when you do not remember which one.
import { MOST_KEPT } from '../crew/engine.js';
import { OFFER } from '../speech/crew.js';
import { readDeadline, when } from '../crew/hackathon.js';

/** `$5`, `500k` or `2m`. Dollars are for Claude Code and tokens for Codex. */
export function amount(text) {
  const [, dollar, n, unit] = text.trim().match(/^(\$?)(\d+(?:\.\d+)?)([km]?)$/i) ?? [];
  if (!n || (dollar && unit)) return null;
  if (!unit) return Number(n) >= 0.1 && Number(n) <= 1000 ? { meter: 'usd', limit: Number(n) } : null;
  const tokens = Math.round(Number(n) * (unit.toLowerCase() === 'k' ? 1e3 : 1e6));
  return tokens >= 10_000 && tokens <= 1e9 ? { meter: 'tokens', limit: tokens } : null;
}

const key = (name) => (room) => room.key({ name });
/** The agent a word stands for: `front` is enough for Frontend. */
const who = (room, word) => {
  const fits = room.engine.agents.filter((a) => word && a.title.toLowerCase().startsWith(word.toLowerCase()));
  return fits.length === 1 ? fits[0] : null;
};

/** run(room, words) returns a text when it cannot be done as typed. */
export const COMMANDS = [
  { name: 'plan', hint: 'what to build', about: 'Make or change the plan', run: (room, words) => (words ? room.plan(words) : room.ask('plan')) },
  { name: 'start', about: 'Start everything that is ready, and keep going', run: (room) => (room.engine.auto ? room.engine.say('It is already going.') : room.key({ name: 'a' })) },
  {
    name: 'stop', hint: 'agent or all', about: 'Stop everyone, or one agent', agents: true, run: (room, words) => {
      if (!words || words.toLowerCase() === 'all') return room.key({ name: 'S' });
      const agent = who(room, words);
      if (!agent) return `There is no agent called ${words}.`;
      room.select(room.engine.agents.indexOf(agent));
      room.key({ name: 's' });
      return null;
    },
  },
  {
    name: 'tell', hint: 'agent, then your message', about: 'Send a message to one agent', agents: true, needs: true, run: (room, words) => {
      const [, name, text] = words.match(/^(\S+)\s*(.*)$/s) ?? [];
      const agent = who(room, name);
      if (!agent) return `There is no agent called ${name}.`;
      room.select(room.engine.agents.indexOf(agent));
      if (text) room.engine.message(agent.id, text);
      else room.ask('message');
      return null;
    },
  },
  { name: 'voice', about: 'Speak a message instead of typing it', run: (room) => (room.ask('message'), room.app.dictate()) },
  {
    name: 'talk', about: 'Hear the crew: read every answer aloud, or stop that', run: (room) => {
      const { app, engine } = room;
      app.talk = app.talk === 'on' ? 'off' : 'on';
      app.quiet();
      if (app.talk === 'on') app.natural.warm();
      engine.say(app.talk === 'on' ? 'The crew reads its answers and questions aloud now. Esc stops one. /talk makes it quiet.' : 'The crew is quiet now. /talk brings its voice back.');
    },
  },
  {
    name: 'natural', hint: 'yes, to download it', about: 'Get a natural voice for the crew. Free, stays on your computer', run: (room, words) => {
      const { app: { natural }, engine } = room;
      if (natural.installed()) return void engine.say(natural.broken ? 'The natural voice is here, but it does not work on this computer.' : 'The crew has its natural voice. /talk lets you hear every answer.');
      if (natural.getting) return void engine.say('The natural voice is on its way.');
      if (words.toLowerCase() !== 'yes') return void engine.say(`The natural voice is ${OFFER}. Type /natural yes to get it.`);
      let shown = -1;
      const onProgress = (part) => {
        const tenth = Math.floor(part * 10);
        if (tenth > shown) engine.say(`Getting the natural voice: ${(shown = tenth) * 10}%. You can go on working.`);
      };
      natural.get({ onProgress }).then(() => engine.say('The natural voice is ready. The next answer you hear uses it.'), (error) => engine.say(`The natural voice is not here yet: ${error.message} /natural yes tries again.`)).then(() => room.app.redraw());
      return null;
    },
  },
  { name: 'skills', about: 'Rank the skills live, change them, find new ones', run: key('w') },
  {
    name: 'duel', hint: 'task, like T3', about: 'Let two skills build the same task, and keep the better one', run: (room, words) => {
      if (words && !/^t\d+$/i.test(words)) return 'Say which task, like /duel T3.';
      const i = room.engine.tasks.findIndex((t) => t.id === words.toUpperCase());
      if (words && i < 0) return `There is no task ${words.toUpperCase()}.`;
      if (words) room.taskAt = i;
      return room.key({ name: 'd' });
    },
  },
  {
    name: 'hackathon', hint: '6h or 18:30', about: 'Work towards a deadline, and get the demo ready', run: (room, words) => {
      if (!words) return room.key({ name: 'h' });
      const { engine } = room;
      const { end, problem } = readDeadline(words, engine.clock());
      if (problem) return problem;
      if (!engine.setDeadline(end)) return 'That deadline does not work.';
      engine.say(`The deadline is ${when(end, engine.clock())}. Press h to see the plan for the time.`);
      return null;
    },
  },
  { name: 'test', about: 'Test the app in a real browser. Uses no tokens', run: key('b') },
  { name: 'changes', about: 'See what an agent changed, and undo it', run: key('v') },
  { name: 'checks', about: 'Choose what must pass before a task is done', run: key('k') },
  {
    name: 'limits', hint: `0 to ${MOST_KEPT}`, about: 'Keep part of your plan free for you', run: (room, words) => {
      if (!words) return room.key({ name: 'l' });
      if (!/^\d+%?$/.test(words) || parseInt(words, 10) > MOST_KEPT) return `Say how many percent to keep, from 0 to ${MOST_KEPT}.`;
      room.engine.setKeep(parseInt(words, 10));
      room.engine.say(room.engine.keep ? `The crew leaves ${room.engine.keep}% of each limit for you.` : 'The crew may use all of your limits.');
      return null;
    },
  },
  {
    name: 'budget', hint: '$5 or 500k', about: 'Set the spending limit', needs: true, run: (room, words) => {
      const wanted = amount(words);
      if (!wanted) return 'Say dollars for Claude Code, like $5, or tokens for Codex, like 500k or 2m.';
      room.engine.setLimit(wanted.meter, wanted.limit);
      const meter = room.engine.meters[wanted.meter];
      room.engine.say(`The limit is ${meter.show(meter.limit)}${meter.unit} now, for ${wanted.meter === 'usd' ? 'Claude Code' : 'Codex'}.`);
      return null;
    },
  },
  { name: 'switch', about: 'Choose the tool, the model and its quality', run: key('x') },
  { name: 'usage', about: 'Token usage and cache hits', run: key('t') },
  { name: 'copies', about: 'Give each new task its own copy of the project, or stop that', run: key('i') },
  { name: 'accounts', about: 'Connect your Claude and Codex accounts', run: key('c') },
  { name: 'session', about: "Open this agent's full session", run: key('o') },
  { name: 'help', about: 'All keys', run: key('?') },
  { name: 'quit', about: 'Quit. Sessions are kept for next time', run: key('q') },
];

const split = (text) => {
  const [, name, space, words] = text.replace(/^\s*\//, '').match(/^\s*(\S*)(\s*)(.*)$/s);
  return { name: name.toLowerCase(), space: Boolean(space), words: words.trim(), raw: words };
};

/**
 * What fits what you typed so far. `fill` is what Tab makes of it, and `ready`
 * says that Enter can run that. If not, something still has to come after it.
 */
export function suggest(text, agents = []) {
  const { name, space, raw } = split(text);
  if (!space) return COMMANDS.filter((c) => c.name.startsWith(name)).map((c) => ({ command: c, label: `/${c.name}`, hint: c.hint, about: c.about, fill: `${c.name}${c.hint ? ' ' : ''}`, ready: !c.needs }));
  const command = COMMANDS.find((c) => c.name === name);
  if (!command) return [];
  if (command.agents && !/\s/.test(raw)) {
    const fits = agents.filter((a) => a.title.toLowerCase().startsWith(raw.toLowerCase()));
    if (fits.length && raw.toLowerCase() !== 'all') {
      return fits.map((a) => ({ command, label: `/${name} ${a.title.toLowerCase()}`, about: a.skills?.length ? a.skills.join(', ') : 'no extra skills', fill: `${name} ${a.title.toLowerCase()}${command.needs ? ' ' : ''}`, ready: !command.needs }));
    }
  }
  return [{ command, label: `/${name}`, hint: command.hint, about: command.about, fill: text, ready: true }];
}

/** Runs it. Returns a text when there is something wrong, and nothing has happened then. */
export function runCommand(room, text) {
  const { name, words } = split(text);
  const command = COMMANDS.find((c) => c.name === name);
  if (!command) return `There is no command /${name}.`;
  if (command.needs && !words) return `/${name} needs ${command.hint}.`;
  if (words && !command.hint) return `/${name} takes nothing after it.`;
  const problem = command.run(room, words);
  return typeof problem === 'string' ? problem : null;
}
