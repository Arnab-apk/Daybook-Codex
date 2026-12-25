import { fromProbe } from '../../src/tryout/tasks.js';

const CHECKS = [
  'schema loads',
  'price is stored as whole paise',
  'normal data can be saved',
  'an event needs a title',
  'a blank title is refused',
  'capacity must be above zero',
  'a negative price is refused',
  'one account per email, whatever the capitals',
  'a student signs up once per event',
  'unknown status is refused',
  'unknown event or student is refused',
  'status and time fill themselves in',
  'a student with registrations cannot be deleted',
  'deleting an event removes its registrations',
  "one event's registrations load without sorting",
  "one student's registrations use an index",
  'upcoming events use an index',
];

export default async ({ probe }) => fromProbe(CHECKS, (await probe('probe.js')).data);
