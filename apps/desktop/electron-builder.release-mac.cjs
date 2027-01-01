// The release build for Macs: the normal config, plus signing with the Apple
// Developer ID of WizeWorks LLC, and the check by Apple ("notarization").
// Only .github/workflows/release.yml uses it. electron-builder itself reads
// the certificate (CSC_LINK, CSC_KEY_PASSWORD) and the key for the check
// (APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER).
// docs/code-signing.md has the setup.
for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'])
  if (!process.env[name]) throw new Error(`${name} is not set. See docs/code-signing.md.`);

module.exports = {
  extends: './electron-builder.yml',
  forceCodeSigning: true,
  mac: {
    // The Developer ID in CSC_LINK. It must have a name here: with `undefined`, the "-" of electron-builder.yml
    // stays, and the app gets the "ad hoc" signature of a local build.
    identity: 'WizeWorks LLC (9PNR8C47AV)',
    hardenedRuntime: true,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: true,
  },
};
