# Windows release channel

The local build works without an update server. A release maintainer can opt in by including a trusted public key and a public HTTPS URL in the installed Windows x64 build. Portable and source sessions skip this mechanism.

1. Keep the Ed25519 private signing key in a protected location outside the project. Export only the matching public key in SPKI PEM format.
2. Before building, create `config/update-channel.json` with these fields, replacing both examples. Everything in `config/` is distributed with the app.

```json
{
  "url": "https://downloads.example.org/cope/latest.json",
  "publicKey": "-----BEGIN PUBLIC KEY-----\nREPLACE_WITH_PUBLIC_KEY\n-----END PUBLIC KEY-----"
}
```

3. Increment the three-part version in the package and lockfile. Run `npm run dist` on Windows. Complete Windows code signing before creating the manifest. The manifest authenticates the final bytes of the installer and does not provide a Windows publisher identity.
4. Set `COPE_SIGNING_KEY_FILE` to the external path of the private PEM key on the release machine. Run `node scripts/sign-update.cjs`. The script verifies the signature against the configured public key and writes `dist/latest.json`. The manifest expires in 30 days. Refresh it before expiry even when the version stays the same.
5. On the release host, place `COPE-Installation-<version>-x64.exe` next to the manifest. Publish the installer first and the manifest last. The build and signing commands do not upload either file.

With automatic checks enabled, installed clients check at startup and every 24 hours. They accept only a newer version for this app and platform with an unexpired signed manifest. The download must match the declared byte count and SHA-256 digest. Installation requires confirmation, an idle app and no active replay connection. COPE checks the file again before opening it.

Run `node --test test/updates.test.js` for offline verification using temporary keys and fixtures. Before enabling a public channel, also test the complete upgrade between two signed builds on a separate Windows profile. Existing builds without a configured channel require a manual upgrade to join it.
