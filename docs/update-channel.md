# Windows updates

DuelLens can follow stable releases or include betas. The installed x64 app checks on startup and every 24 hours when automatic checks are enabled. Settings also has a manual check, release notes, download progress and a choice to install now or at the next exit. Cancel an exit installation from the same panel. An active analysis or replay prevents installation. A missed exit installation must be selected again next time.

The portable build checks for releases and waits for a click before downloading. Use **Show in folder** to find the verified portable executable. Close DuelLens before replacing your existing copy. Source builds and local packages without a channel make no update requests.

## One-time repository setup

Use a public GitHub repository with Actions enabled. Each fork needs its own key. The repository name comes from the workflow, so builds from a fork never register users with the upstream feed.

1. Choose who can approve releases. Create the **cope-publish** GitHub environment, restrict deployments to tags matching `v*`, and require a trusted reviewer. Restrict creation of release tags to maintainers. Check the tagged commit before approving a run.
2. Create the **cope-renew** environment. Allow only the default branch. Protect that branch and review changes to workflow and signing code. A scheduled job needs access without a manual approval every week.
3. Generate an Ed25519 key pair on a trusted machine. Keep an encrypted backup outside this repository. Add the private PKCS#8 PEM as an environment secret named `COPE_SIGNING_KEY` in both environments. Never add it as a repository file. Set the repository variable `COPE_PUBLIC_KEY` to the corresponding public SPKI PEM, including the header and footer. Only the public key ships with the app.
4. The release workflow and scripts must be on the tag you publish. Scheduled runs also need the workflow on the default branch. If you keep the product on a separate branch, the renewal job on the default branch can check out a reviewed, pinned commit containing these scripts.
5. In **Actions → COPE Windows release**, use **Run workflow** on the default branch to verify the key pair. With no existing feed this safely exits without publishing anything.

Setting the public variable enables the workflows. Without it, merging the code leaves release jobs inactive. The repository token needs permission to write release assets and the dedicated `cope-updates` branch. Regular pull request checks use read-only permissions and temporary keys.

## Publish a version

1. Test the chosen commit. Optionally add plain-text notes in `releases/v2.0.0-beta.1.md` before tagging. Otherwise the workflow requests GitHub-generated notes. DuelLens displays the first 3,000 characters as text.
2. Create a tag such as `v2.0.0-beta.1` or `v2.0.0` on that commit. Review and approve the deployment. The job sets the package version from the tag in its own checkout, installs dependencies, runs the tests and builds both Windows executables. It leaves the source branch version alone.
3. GitHub Releases receives both executables and a signed metadata snapshot, `latest.json`. A beta is a prerelease. The stable channel ignores betas. Beta users receive the newest eligible release across both tracks, including the final version. Switching off beta access never downgrades an installation.
4. Verify the release assets and the live `latest.json` on the **cope-updates** branch. The client fetches the live file from GitHub over HTTPS. Binary URLs are derived from the embedded repository, version and package type. If publishing succeeds but updating the live file fails, correct the feed before announcing the release. Never reuse an existing release version.
5. Install the first enabled build manually. Older builds without a configured key cannot join a channel automatically. Check an actual upgrade on a separate Windows profile before announcing the first stable release.

The live feed has separate signed stable and beta entries. Each binds the app, repository, platform, version, notes, expiration, file lengths and SHA-256 digests. The files are verified again before launch or reveal. Publishing a release does not install it for anyone without their confirmation.

## Maintenance

- Signed entries expire after 30 days. Every Tuesday at 06:17 UTC the renewal job verifies each previous signature before refreshing the expiration. It cannot change a version or digest through the renewal command. The original snapshot attached to the GitHub release stays unchanged.
- Monitor scheduled runs. GitHub may disable schedules in inactive public repositories. Re-enable the workflow and run it manually if necessary. Retire a compromised channel instead of renewing its data. A changed signing key requires a manual installation for clients that only trust the old key.
- Ed25519 authenticates the update metadata. Windows publisher identity requires separate Authenticode signing. Configure that in the build step before generating metadata if available. The project does not ship a Windows signing certificate.
- Local tests use `node --test test/update*.test.js`. For an isolated packaging test, use `node scripts/release.cjs prepare` with `GITHUB_REPOSITORY`, `GITHUB_REF_TYPE=tag`, `GITHUB_REF_NAME` and a temporary `COPE_PUBLIC_KEY` in a disposable checkout. Then run `npm ci`, `npm run dist` and `node scripts/sign-update.cjs` with `COPE_SIGNING_KEY_FILE` pointing outside the checkout. The local signing command writes a single-track snapshot to `dist/latest.json` and uploads nothing.
