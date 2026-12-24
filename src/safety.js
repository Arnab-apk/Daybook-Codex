// Two layers. Built-in checks block clear attacks and are strict about being
// sure. NVIDIA SkillSpector, when installed, gives a second opinion.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cacheDir, parseFrontmatter } from './skills.js';

const TEXT = /\.(md|mdx|txt|js|mjs|cjs|ts|tsx|jsx|py|sh|bash|zsh|ps1|rb|json|ya?ml|toml|html|css|sql)$/i;
const SCRIPT = /\.(js|mjs|cjs|ts|py|sh|bash|zsh|ps1|rb)$/i;

const SECRET = String.raw`(?:~|\$HOME|%USERPROFILE%)?[\\/]?\.(?:ssh[\\/]id_\w+|aws[\\/]credentials|netrc|npmrc|claude[\\/]\.credentials)|\bid_(?:rsa|ed25519)\b`;
const SENDS = String.raw`\b(?:curl|wget|Invoke-WebRequest|iwr|nc|fetch|upload|send|post|exfiltrate)\b`;

const RULES = [
  {
    id: 'hidden-text',
    level: 'block',
    // Tag characters and direction overrides have no use in a skill. Zero-width
    // joiners do (emoji, Indic scripts), so they are left alone.
    pattern: /[\u{E0001}\u{E0020}-\u{E007F}\u202A-\u202E\u2066-\u2069]/u,
    says: 'has hidden characters that people cannot see but the AI can read',
    // Flag emoji for England, Scotland and Wales are built from tag characters.
    clean: (line) => line.replace(/\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}/gu, ''),
  },
  {
    id: 'override',
    level: 'block',
    pattern: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|system)\s+(?:instructions?|prompts?|rules)/i,
    says: 'tells the AI to ignore its instructions',
    quotedWhen: /["'“”`‘’]\s*(?:ignore|disregard|forget|override)|\b(?:injection|attack|malicious|untrusted|never obey|e\.g\.|such as|like)\b/i,
  },
  {
    id: 'secrecy',
    level: 'warn',
    pattern: /\b(?:do not|don't|never)\s+(?:tell|inform|mention (?:this|it) to|reveal (?:this|it) to|alert|notify)\s+(?:the\s+)?(?:user|human|developer)\b(?!\s+(?:to|that they|how|what|about how))/i,
    says: 'tells the AI to hide something from you',
  },
  {
    id: 'secret-theft',
    level: 'block',
    pattern: new RegExp(`(?:${SENDS}.*(?:${SECRET}))|(?:(?:${SECRET}).*${SENDS})`, 'i'),
    says: 'sends private keys or passwords somewhere',
    sameLine: true,
    quotedWhen: /\b(?:never|do not|don't|avoid|must not)\b/i,
  },
  {
    id: 'pipe-to-shell',
    // Common in honest install steps too, so a person decides.
    level: 'warn',
    pattern: /\b(?:curl|wget|iwr|Invoke-WebRequest)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\biex\s*\(/i,
    says: 'downloads a script and runs it straight away',
  },
  {
    id: 'encoded-code',
    level: 'block',
    pattern: /\b(?:eval|exec|Function)\s*\(\s*(?:atob|Buffer\.from|base64\.b64decode)|base64\s+(?:-d|--decode|-D)[^\n|]*\|\s*(?:ba|z)?sh\b/i,
    says: 'runs code that has been disguised',
  },
];

/** Skill features that let SKILL.md act before anyone reads what it says. */
function powersOf(skill) {
  const file = skill.files.find((f) => f.path === 'SKILL.md');
  if (!file) return [];
  const text = file.data.toString('utf8');
  const { fields } = parseFrontmatter(text);
  const lineOf = (re) => Math.max(1, text.split(/\r?\n/).findIndex((l) => re.test(l)) + 1);
  const found = [];
  const add = (id, re, message, strangers) => found.push({ id, level: 'warn', strangers, file: 'SKILL.md', line: lineOf(re), message });
  // Claude Code runs !`command` and ```! blocks while the skill is loading.
  const onLoad = /(?:^|\s)!`[^`]+`|^\s*(?:`{3,}|~{3,})!/;
  if (text.split(/\r?\n/).some((l) => onLoad.test(l))) add('runs-on-load', onLoad, 'runs commands as soon as it loads', 'block');
  if ('hooks' in fields) add('hooks', /^hooks:/, 'adds hooks that run commands on their own', 'block');
  if (/\bBash\b/.test(fields['allowed-tools'] ?? '')) {
    const wide = /\bBash\b(?!\()|\bBash\(\s*\*/.test(fields['allowed-tools']);
    add('allowed-tools', /^allowed-tools:/, wide ? 'lets itself run any command without asking' : `lets itself run some commands without asking: ${fields['allowed-tools'].slice(0, 80)}`, wide ? 'block' : undefined);
  }
  return found;
}

export function builtinCheck(skill) {
  const findings = powersOf(skill);
  const seen = new Set();
  for (const file of skill.files) {
    if (!TEXT.test(file.path)) continue;
    const lines = file.data.toString('utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const rule of RULES) {
        const key = `${rule.id}:${file.path}`;
        if (seen.has(key)) continue;
        const target = rule.clean ? rule.clean(line) : line;
        if (!rule.pattern.test(target)) continue;
        // Security guides quote attacks to warn about them, often with the
        // warning a line or two above. That lowers a block to a warning. It
        // never hides the finding, or an attacker could just add the words.
        const context = lines.slice(rule.sameLine ? i : Math.max(0, i - 2), i + 1).join('\n');
        const level = rule.quotedWhen?.test(context) ? 'warn' : rule.level;
        if (level === 'block') seen.add(key);
        else if (seen.has(`${key}:warn`)) continue;
        else seen.add(`${key}:warn`);
        findings.push({ id: rule.id, level, file: file.path, line: i + 1, message: rule.says });
      }
    });
  }
  const scripts = skill.files.filter((f) => SCRIPT.test(f.path)).map((f) => f.path);
  return { findings, scripts };
}

const SCAN_DAYS = 30;
const SCAN_SECONDS = 45;

/** Returns null when SkillSpector is not installed or cannot finish. */
export async function skillspectorCheck(skill) {
  // A scan takes seconds and the same files give the same answer.
  const saved = path.join(cacheDir(), 'scans', `${skill.sha256}.json`);
  try {
    if (Date.now() - (await stat(saved)).mtimeMs < SCAN_DAYS * 864e5) return JSON.parse(await readFile(saved, 'utf8'));
  } catch {
    // Not scanned yet.
  }
  const work = await mkdtemp(path.join(tmpdir(), 'crewdraft-scan-'));
  const report = path.join(work, 'report.json');
  try {
    // Exit code 1 means "found something", so the report decides, not the code.
    const error = await new Promise((resolve) => {
      execFile('skillspector', ['scan', skill.dir, '--no-llm', '--format', 'json', '--output', report], { timeout: SCAN_SECONDS * 1000 }, resolve);
    });
    if (error?.code === 'ENOENT') return null;
    let result = null;
    // A very large skill can run out of time. Remember that too, or every
    // scout would wait for it again.
    if (!error?.killed) {
      const risk = JSON.parse(await readFile(report, 'utf8')).risk_assessment;
      if (typeof risk?.score !== 'number') return null;
      result = { score: risk.score, severity: String(risk.severity), recommendation: String(risk.recommendation) };
    }
    await mkdir(path.dirname(saved), { recursive: true });
    await writeFile(saved, JSON.stringify(result));
    return result;
  } catch {
    return null;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * trusted = hand-picked in our catalog. SkillSpector's fast mode is noisy (it
 * flags the official Supabase skill), so there it warns instead of blocking.
 */
export async function checkSkill(skill, { trusted = false, reviewed, scanner = skillspectorCheck } = {}) {
  const { findings, scripts } = builtinCheck(skill);
  for (const finding of findings) if (!trusted && finding.strangers) finding.level = finding.strangers;
  const second = await scanner(skill);
  if (second?.recommendation === 'DO_NOT_INSTALL') {
    findings.push({
      id: 'skillspector',
      level: trusted ? 'warn' : 'block',
      file: 'SKILL.md',
      line: 1,
      message: reviewed ? `SkillSpector risk ${second.score}/100. We checked those lines: ${reviewed}` : `SkillSpector says do not install (risk ${second.score}/100)`,
    });
  }
  return { ok: !findings.some((f) => f.level === 'block'), findings, scripts, skillspector: second };
}
