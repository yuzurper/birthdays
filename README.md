# Birthdays

A small birthday list for a phone home screen. It sends one notification at 9 AM on the day.

- `index.html`, `sw.js`: the page. GitHub Pages serves it.
- `worker/`: a Cloudflare Worker that stores the list and sends the notifications.

No names or dates are in this repository. The list is in the Worker's storage, behind a private key.

To run the Worker tests, use `node worker/test.mjs`.
