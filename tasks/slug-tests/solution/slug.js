/**
 * Turns a title into a slug.
 *
 * - Lower case letters a to z, digits and single dashes only. "Crème brûlée!" gives "creme-brulee".
 * - No dash at the start or the end.
 * - At most 50 characters, including any number added to make it unique.
 * - A title with nothing usable gives "untitled".
 * - If the slug is in `taken`, adds -2, then -3 and so on until it is free.
 * - Throws a TypeError if the title is not text.
 */
export function makeSlug(title, taken = []) {
  if (typeof title !== 'string') throw new TypeError('title must be text');
  const base =
    title
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
      .replace(/-+$/g, '') || 'untitled';
  let slug = base;
  for (let n = 2; taken.includes(slug); n++) {
    const end = `-${n}`;
    slug = base.slice(0, 50 - end.length).replace(/-+$/g, '') + end;
  }
  return slug;
}
