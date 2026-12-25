// The first screen: one question, what do you want to build?
import { drawKeys } from './app.js';
import { drawBeams, drawCrowd, drawGround, drawLogo, drawPlayer, LOGO_WIDTH, SPRITE } from './art.js';
import { C } from './colour.js';
import { Input } from './input.js';

const IDEAS = ['food waste tracker for my hostel', 'split bills with flatmates over UPI', 'AI notes from lecture recordings', 'find a cricket game near me', 'a CLI that tidies my downloads folder'];
const TEAM = ['frontend', 'backend', 'lead', 'ai', 'tester'];

export class Home {
  constructor({ idea = '' } = {}) {
    this.input = new Input({ value: idea, max: 200 });
    this.started = 0;
    this.problem = '';
  }

  moving() {
    return true;
  }

  key(key) {
    this.problem = '';
    if (key.name === 'esc') return this.close(null);
    if (key.name === 'tab') return this.input.set(this.suggestion ?? IDEAS[0]);
    if (key.name === '?' && !this.input.value) return this.close({ tour: true });
    if (key.name === 'ctrl-o') return this.close({ accounts: true });
    if (key.name !== 'enter') return this.input.key(key);
    if (this.input.value.trim().length < 3) this.problem = 'Tell me in a few words what you want to build.';
    else this.close({ idea: this.input.value.trim() });
  }

  draw(canvas, { t }) {
    this.started ||= t;
    const age = this.app.calm ? 9 : t - this.started;
    const { width: W, height: H } = canvas;
    const crowd = Math.min(5, Math.max(1, Math.floor(H / 7)));
    drawCrowd(canvas, 0, 0, W, crowd, t, Math.max(0, 1 - age / 2.5));
    drawBeams(canvas, 0, crowd, t);

    const tall = H >= 24;
    let y = crowd + (tall ? 2 : 1);
    if (W > LOGO_WIDTH + 2) drawLogo(canvas, Math.floor((W - LOGO_WIDTH) / 2), y, t, { built: age / 0.9 });
    else canvas.text(Math.floor((W - 9) / 2), y + 1, 'CREWDRAFT', { fg: C.amber, bold: true });
    y += 4;
    const line = 'Skills try out. The best ones make your AI crew.';
    canvas.text(Math.floor((W - line.length) / 2), y, line, { fg: C.grey });

    y += tall ? 3 : 2;
    const w = Math.min(70, W - 4);
    const x = Math.floor((W - w) / 2);
    canvas.box(x, y, w, 3, { fg: this.problem ? C.coral : C.amber, title: 'What do you want to build?', titleStyle: { fg: C.chalk, bold: true } });
    this.suggestion = IDEAS[Math.floor(t / 4) % IDEAS.length];
    this.input.placeholder = this.suggestion;
    this.input.draw(canvas, x + 2, y + 1, w - 4, t);
    if (this.problem) canvas.text(x + 2, y + 3, this.problem, { fg: C.coral });
    else {
      const end = canvas.text(x + 2, y + 3, 'Ctrl+T', { fg: C.mist });
      canvas.text(end + 1, y + 3, 'to say it instead', { fg: C.dusk });
      this.app.area?.(x + 2, y + 3, 24, 1, 'ctrl-t');
    }

    // The team warms up along the bottom, coming on one by one.
    const ground = H - 3;
    if (ground - SPRITE.height > y + 3) {
      drawGround(canvas, 0, ground, W, t * 3);
      const gap = Math.floor(W / (TEAM.length + 1));
      TEAM.forEach((id, i) => {
        const home = gap * (i + 1) - 4;
        const walk = Math.min(1, Math.max(0, (age - 0.4 - i * 0.18) / 0.9));
        const at = Math.round(-SPRITE.width + (home + SPRITE.width) * (1 - (1 - walk) ** 2));
        const pose = walk < 1 ? 'run' : Math.floor(t / 2.5) % TEAM.length === i ? 'cheer' : 'idle';
        drawPlayer(canvas, at, ground - SPRITE.height, id, pose, t + i * 0.3);
      });
    }
    drawKeys(canvas, H - 1, [['Enter', 'go'], ['Tab', 'use this example'], !this.input.value && ['?', 'take the tour'], ['Ctrl+O', 'accounts'], ['Esc', 'quit']], 1, this.app);
  }
}
