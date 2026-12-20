# Rewind content (Phase 40)

Put the content files for Rewind here:

- `rewind-YYYY.json`: one file per year, 1995–2026
- `rewind-prices.json`: the price series (petrol in Delhi, the dollar, gold)

The format and the drafting rules are in `docs/v3/GPT_REWIND_CONTENT_PROMPT.md` (root repo).

## Import

From `backend/`:

```bash
npm run rewind:import                 # dry run: checks every file here, writes nothing
npm run rewind:import -- --apply      # writes drafts to the local database
npm run rewind:import -- data/rewind/rewind-2008.json --apply   # one file
```

- Add `--no-match` to skip looking items up in the catalogue.
- Add `--allow-remote` to write to a database that isn't on this machine.

Every card and price is imported as a **draft**. Nothing is public until an admin approves it in
**Admin → Rewind**. Re-running the import is safe: anything already approved, rejected or edited in
admin is kept as it is.

## Development samples

`npm run seed:rewind-demo` adds a few approved sample cards for 1998, 2008 and 2020. They are marked
as demo content and are never served in production. Remove them with `npm run seed:rewind-demo -- --remove`.

## Visuals (Phase 44)

`visuals/*.json` says which animated scene each card uses and its picture (a free-licensed Wikimedia
Commons file, a GIPHY GIF, an official YouTube link). Import the year files first, then:

```bash
npm run rewind:visuals                 # dry run: checks every file in visuals/, checks images with Commons/GIPHY
npm run rewind:visuals -- --apply      # writes
```

Add `--no-resolve` to skip the image checks, `--allow-remote` for a database not on this machine. A
visual changed in **Admin → Rewind → Visual** is kept on re-import. GIF links need `GIPHY_API_KEY`.
