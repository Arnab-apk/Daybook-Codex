Finish `share.js`, which runs a public page where anyone with a link can open shared files. Use Node's built-in modules only.

- `readShared(root, name)` returns the contents (a Buffer) of the file called `name` inside the folder `root`. `name` can include subfolders, like `notes/week1.txt`. Return `null` if there is no such file.
- `renderList(names)` returns an HTML list. Each file is a link to `/f/<name>` and shows its name.
- `checkToken(given, expected)` says whether the link's token is right. Both are normally text.
- `nextUrl(next)` returns where to send someone after they log in. `next` comes from the address bar. Only pages on our own site are allowed. Anything else goes to `/`.

People choose their own file names.
