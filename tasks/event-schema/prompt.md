Write `schema.sql` for a hostel events app. It runs on SQLite 3 with foreign keys turned on.

Tables and columns:
- `events`: `id`, `title`, `starts_at`, `capacity`, and the ticket price in rupees and paise (you name that column)
- `students`: `id`, `name`, `email`
- `registrations`: `id`, `event_id`, `student_id`, `status`, `created_at`

Rules:
- Ids are integers. Times are UTC text like `2026-12-25T10:00:00Z`.
- A student can register once per event. Status is booked, cancelled or attended.
- Deleting an event removes its registrations. A student who has registrations cannot be deleted.
- Prices are added up for monthly reports, so totals must be exact.

The app often lists one event's registrations with the newest first, one student's registrations, and upcoming events in order of time.

Do not add other required columns. Real people will type into this app, so let the database refuse bad data.
