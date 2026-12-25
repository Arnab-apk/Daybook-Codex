Build a small JSON API for notes in `server.js`. Use `node:http` only, no packages. Keep the notes in memory.

Export `createServer()`, which returns the server without starting it.

Routes:
- `POST /notes` with `{ "title": "...", "body": "..." }`. Title is required text. Body is optional text.
- `GET /notes` lists notes
- `GET /notes/:id`
- `PATCH /notes/:id` changes the title, the body or both
- `DELETE /notes/:id`

A mobile app on slow connections will use it, some people will have thousands of notes, and it is open to the internet.
