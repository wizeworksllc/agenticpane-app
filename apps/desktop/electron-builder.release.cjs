// The release build: the normal config, plus signing with Azure Artifact
// Signing as Wize Works LLC. Only .github/workflows/release.yml uses it, after
// it signs in to Azure. A build on a computer uses electron-builder.yml, which
// does not sign. The values come from repository variables; none is a secret.
// docs/code-signing.md has the setup.
const need = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. See docs/code-signing.md.`);
  return v;
};

module.exports = {
  extends: './electron-builder.yml',
  win: {
    azureSignOptions: {
      // Must be the subject of the certificate, letter for letter.
      publisherName: need('SIGN_PUBLISHER'),
      endpoint: need('SIGN_ENDPOINT'),
      codeSigningAccountName: need('SIGN_ACCOUNT'),
      certificateProfileName: need('SIGN_PROFILE'),
    },
  },
};
