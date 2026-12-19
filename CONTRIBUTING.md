# Contributing to iD+

Thanks for helping. iD+ is a small project on top of [iD](https://github.com/openstreetmap/iD), so a few things work a little differently from iD itself.

## Bugs and ideas

Open an [issue](https://github.com/gangerang/id-plus/issues/new/choose). Say which iD+ version you're on (bottom right of the map). If plain iD does the same thing, report it to [iD](https://github.com/openstreetmap/iD/issues) instead, since iD+ picks up iD's fixes.

Security problems go through the **Security** tab, not a public issue. See [SECURITY.md](SECURITY.md).

## Setting up

You need Node.js 22 or newer.

```bash
git clone https://github.com/<you>/id-plus.git
cd id-plus
npm install
npm start          # http://127.0.0.1:8080, rebuilt as you edit
```

A local build saves edits to the live OpenStreetMap database. Test against the [OSM dev server](https://master.apis.dev.openstreetmap.org) by setting `ID_API_CONNECTION_URL` and `ID_API_CONNECTION_API_URL` (see the README), or don't upload.

The Strava heatmap needs `ID_STRAVA_HEAT_URL` and an OSM account with enough changesets. You don't need it for anything else.

## Sending a change

1. Branch from `dev`, and open your pull request against `dev`. `main` is what's deployed, and only releases go there.
2. Run `npm test` before you push. It lints, builds, type checks and runs the tests. `npx vitest run test/spec/path/to/file` runs one test file.
3. Add tests for new behaviour where you can, next to the existing ones in `test/spec/`.
4. Add a line under `## Unreleased` in [IDPLUS_CHANGELOG.md](IDPLUS_CHANGELOG.md) for anything people will notice.
5. Keep the pull request to one change, and say what it does and how you checked it.

### Keeping close to iD

iD+ regularly merges new iD releases, so changes to iD's own files make that harder. Where you can:

- put new features in new files, and keep edits to iD's files small, with a short comment saying why;
- don't reformat or reorder iD's code you aren't changing;
- leave iD's own strings in `data/core.yaml` alone, and add new keys for iD+ text.

If a fix belongs in iD itself, it's best sent to iD first.

## Translations

iD+'s own strings are English only for now. iD's strings are translated through iD's Transifex project.

## Code style

iD's guide in [docs/iD-CONTRIBUTING.md](docs/iD-CONTRIBUTING.md) applies. `npm run lint:fix` fixes most lint problems.

## Licence

By contributing you agree that your work is released under the project's [ISC License](LICENSE.md).

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
