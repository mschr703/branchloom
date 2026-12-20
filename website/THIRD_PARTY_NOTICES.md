# Third-Party Notices (`website/`)

This standalone marketing website bundles only self-hosted fonts from one runtime npm package. No third-party tracking scripts, analytics SDKs, or external CDN fonts are loaded at runtime.

## Runtime / Distributed Assets

### IBM Plex Sans (`@fontsource-variable/ibm-plex-sans`)
- **Copyright:** Copyright 2019 IBM Corp. All rights reserved.
- **License:** SIL Open Font License, Version 1.1 (`OFL-1.1`)
- **Upstream:** https://github.com/IBM/plex and https://fontsource.org/fonts/ibm-plex-sans
- **Distribution note:** The static website build (`scripts/build.mjs`) copies the variable WOFF2 files (`ibm-plex-sans-latin-wght-normal.woff2`, `ibm-plex-sans-latin-ext-wght-normal.woff2`) together with the complete SIL Open Font License 1.1 text to `dist/assets/fonts/OFL-1.1.txt`.

### Branchloom Original Assets
- `src/assets/branchloom-mark.svg`, `src/assets/favicon.ico`, `src/assets/og-image.png`, and `src/assets/media/atlas-*` are original Branchloom project assets and desktop captures from this repository.
- Mobile WebP posters use the corresponding Atlas PNG captures at 720 pixels wide. They were exported with Sharp 0.35.6 (Apache-2.0) at quality 86, effort 6 and smart subsampling. The encoder is not distributed with the site.

## Development-Only Tooling (Not Bundled in `dist/`)

### `pngjs`
- **License:** MIT (see `node_modules/pngjs/LICENSE`)
- **Role:** Decodes PNG pixels and checks CRCs during release verification.

### `impeccable`
- **License:** Apache License 2.0 (`Apache-2.0`)
- **Role:** Local `devDependency` used exclusively for design-quality checks (`npm run check:impeccable`); never shipped in `website/dist/`.
