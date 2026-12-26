// How things in a terminal are said. The model reads letters well, but it has
// never seen a file name.
const NAMES = { src: 'source', js: 'J S', ts: 'T S', jsx: 'J S X', tsx: 'T S X', json: 'jason', css: 'C S S', html: 'H T M L', md: 'M D', py: 'pie', sql: 'sequel', yml: 'yammel', yaml: 'yammel', env: 'env', npm: 'N P M', npx: 'N P X', api: 'A P I', url: 'U R L', db: 'D B', ui: 'U I', cli: 'C L I' };
const word = (one) => NAMES[one.toLowerCase()] ?? one.replace(/([a-z])([A-Z])/g, '$1 $2');

/** src/loginPage.js becomes "source slash login Page dot J S". */
export function pronounce(text) {
  return text
    .replace(/\bSQLite\b/gi, 'sequel lite')
    .replace(/\bPostgreSQL\b/gi, 'postgres')
    .replace(/\blocalhost:(\d+)/gi, 'local host $1')
    // Paths and file names, but not "and/or", 24/7 or the end of a sentence.
    .replace(/(?:\.{0,2}\/)?[\w@-]+(?:\/[\w@.-]*\w)+|\b[\w-]+\.(?:jsx?|tsx?|json|css|html|md|py|sql|ya?ml|env)\b/g, (found) => (/^(and\/or|[\d/]+)$/i.test(found) ? found.replace(/(?<=[a-z])\//i, ' ') : found.replace(/^\.{0,2}\//, '').split(/([/.])/).map((part) => ({ '/': ' slash ', '.': ' dot ' })[part] ?? part.split(/[-_]/).map(word).join(' ')).join('')))
    .replace(/\b(npm|npx|API|URL|CLI|UI|CSS|HTML|JSON|SQL)(s?)\b/g, (_, name, s) => `${word(name)}${s && "'s"}`)
    .replace(/(\d)%/g, '$1 percent')
    .replace(/\s*->\s*|\s*→\s*/g, ' to ')
    .replace(/ & /g, ' and ')
    .replace(/\s+/g, ' ')
    .trim();
}
