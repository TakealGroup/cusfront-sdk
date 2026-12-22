# Releasing `@takeal/cusfront-sdk`

The SDK has its own version. It started at `0.5.0` together with every other
Takeal service and moves on its own from there: a fix in the SDK is a new SDK
patch release, whatever the platform does. The platform versions an SDK
release works with are in `SUPPORTED_MEISTER` (`src/compat.ts`), a semver
range such as `">=0.5.0, <0.6.0"`; `client.ready()` checks it against the
deployment at run time.

Before a release, check the range: widen it when the SDK was tested against a
newer platform, narrow it when the SDK relies on something only a newer
platform has. The platform changelog (`CHANGELOG.md` in the meister repo)
mentions SDK releases that matter to operators, with the SDK's version.

## Publishing

A pushed `v*` tag is mirrored to GitHub, and `.github/workflows/publish.yml`
there checks, builds and publishes it. npm trusts that repository and that
workflow file (Trusted Publishing), so no token exists anywhere. A version with
a suffix (`-rc1`) goes under the `rc` dist-tag. Renaming the workflow file or
the repository means setting the trusted publisher up again on npmjs.com.

## Steps

```bash
# 1. Types from the API this release was checked against.
curl https://api.<deployment>/docs/openapi.json > openapi-snapshot.json
npm run refresh-types

# 2. The SDK's own next version. Add a dated CHANGELOG section, check
#    SUPPORTED_MEISTER in src/compat.ts.
npm version 0.5.0 --no-git-tag-version

# 3. Dry run. prepublishOnly runs typecheck, tests and build first.
npm publish --access public --dry-run

# 4. Commit, then tag this repo with the same version. The tag publishes.
git tag v0.5.0 && git push origin v0.5.0

# 5. Check that the published package installs and imports.
cd "$(mktemp -d)" && npm init -y >/dev/null && npm i @takeal/cusfront-sdk@0.5.0
node -e "import('@takeal/cusfront-sdk').then(m => console.log(typeof m.createClient))"    # function
node -e "import('@takeal/cusfront-sdk/push').then(m => console.log(typeof m.PushResource))" # function
```

The tarball ships `dist/`, `README.md`, `CHANGELOG.md`, `LICENSE` and
`package.json` only. If `files` in `package.json` changes, read the dry-run
file list before publishing.

## Repository link

npm renders `repository.url` as a link. It only opens for people who aren't
signed in to git.wiseless.net when both the repository and the organization
that owns it are public.
