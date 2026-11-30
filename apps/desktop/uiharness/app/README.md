# Full app harness

Boots the real `Shell` and every module against an in-memory Supabase and Tauri. Not part of any shipped build.

```
HARNESS_PORT=1480 npx vite --config uiharness/app/vite.config.ts     # from apps/desktop
open "http://localhost:1480/uiharness/app.html?ui=next&module=vault&theme=light&os=mac&state=ok"
node uiharness/app/shots/smoke.mjs http://localhost:1480              # needs playwright-core, see the top of the file
```

| File | Job |
|---|---|
| `query.js` | every query switch, parsed once |
| `boot.js` | localStorage, installs the stubs, imports `src/main.tsx` |
| `clock.js` | freezes the starting instant (Sun Nov 29 2026, 2:10 PM local) |
| `db.js` | tables, PostgREST filters and embeds, writes, change events |
| `backend.js` | loads the seed, roles and refusals, triggers |
| `rpc.js` | every RPC the app calls |
| `net.js`, `net-state.js`, `realtime.js` | fetch, auth, storage, live switches, WebSocket |
| `native.js`, `content.js`, `previews.js` | Tauri commands, in-memory disk, part pictures |
| `control.js` | `window.__harness`: other people, disk edits, failures |
| `seed/` | invented people, parts, tasks, purchases, laps, notes |

Everything is invented. Adding an RPC, table or command to the app means adding it here; `window.__misses` lists what the stub could not answer.
