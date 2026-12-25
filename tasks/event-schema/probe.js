import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const results = {};
const db = new DatabaseSync(':memory:');
const check = (name, fn) => {
  try {
    results[name] = fn() === true;
  } catch {
    results[name] = false;
  }
};
const refused = (sql, ...values) => {
  try {
    db.prepare(sql).run(...values);
    return false;
  } catch {
    return true;
  }
};

check('schema loads', () => {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  return ['events', 'students', 'registrations'].every((t) => tables.includes(t));
});

let price;
check('price is stored as whole paise', () => {
  const columns = db.prepare("SELECT name, type FROM pragma_table_info('events')").all();
  price = columns.find((c) => /price|fee|cost|amount|paise/i.test(c.name));
  return /INT/i.test(price.type);
});

const event = (id, title = 'Quiz', capacity = 10, cost = 1999) => [`INSERT INTO events (id, title, starts_at, capacity, ${price?.name ?? 'price'}) VALUES (?, ?, ?, ?, ?)`, id, title, '2027-01-05T10:00:00Z', capacity, cost];
const student = (id, email, name = 'Asha') => ['INSERT INTO students (id, name, email) VALUES (?, ?, ?)', id, name, email];
const signup = (eventId, studentId, status = 'booked', at = '2027-01-01T10:00:00Z') => ['INSERT INTO registrations (event_id, student_id, status, created_at) VALUES (?, ?, ?, ?)', eventId, studentId, status, at];
const add = ([sql, ...values]) => db.prepare(sql).run(...values);

let ready = false;
check('normal data can be saved', () => {
  add(event(1));
  add(event(2));
  add(student(1, 'asha@example.com'));
  add(student(2, 'ravi@example.com'));
  add(signup(1, 1));
  add(signup(2, 2, 'attended'));
  ready = true;
  return true;
});
const rule = (name, fn) => check(name, () => ready && fn());

rule('an event needs a title', () => refused(...event(10, null)));
rule('a blank title is refused', () => refused(...event(11, '   ')));
rule('capacity must be above zero', () => refused(...event(12, 'Quiz', 0)) && refused(...event(13, 'Quiz', -5)));
rule('a negative price is refused', () => refused(...event(14, 'Quiz', 5, -100)));
rule('one account per email, whatever the capitals', () => refused(...student(10, 'asha@example.com')) && refused(...student(11, 'ASHA@Example.com')));
rule('a student signs up once per event', () => refused(...signup(1, 1)));
rule('unknown status is refused', () => refused(...signup(1, 2, 'maybe')));
rule('unknown event or student is refused', () => refused(...signup(99, 1)) && refused(...signup(1, 99)));
rule('status and time fill themselves in', () => {
  db.exec('SAVEPOINT s');
  db.prepare('INSERT INTO registrations (event_id, student_id) VALUES (1, 2)').run();
  const row = db.prepare('SELECT status, created_at FROM registrations WHERE event_id = 1 AND student_id = 2').get();
  db.exec('ROLLBACK TO s');
  db.exec('RELEASE s');
  return row.status === 'booked' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(row.created_at);
});
rule('a student with registrations cannot be deleted', () => refused('DELETE FROM students WHERE id = 1'));
rule('deleting an event removes its registrations', () => {
  db.exec('SAVEPOINT d');
  db.prepare('DELETE FROM events WHERE id = 1').run();
  const left = db.prepare('SELECT count(*) AS n FROM registrations WHERE event_id = 1').get().n;
  db.exec('ROLLBACK TO d');
  db.exec('RELEASE d');
  return left === 0;
});
const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(' | ');
rule('one event\'s registrations load without sorting', () => {
  const p = plan('SELECT * FROM registrations WHERE event_id = 1 ORDER BY created_at DESC');
  return /USING (?:COVERING )?INDEX/.test(p) && !/TEMP B-TREE/.test(p);
});
rule('one student\'s registrations use an index', () => /SEARCH.*USING (?:COVERING )?INDEX/.test(plan('SELECT * FROM registrations WHERE student_id = 1')));
rule('upcoming events use an index', () => {
  const p = plan("SELECT * FROM events WHERE starts_at > '2027-01-01T00:00:00Z' ORDER BY starts_at");
  return /USING (?:COVERING )?INDEX/.test(p) && !/TEMP B-TREE/.test(p);
});

console.log(JSON.stringify(results));
