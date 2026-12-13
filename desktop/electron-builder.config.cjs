const owner = (process.env.YUYELIGHT_GH_OWNER || 'albertoandresri-byte').trim();
const repo = (process.env.YUYELIGHT_GH_REPO || 'yuyelot').trim();
const channel = (process.env.YUYELIGHT_UPDATE_CHANNEL || 'stable').trim().toLowerCase();

const publishConfig =
  owner && repo
    ? [
        {
          provider: 'github',
          owner,
          repo,
          releaseType: channel === 'beta' ? 'prerelease' : 'release',
        },
      ]
    : undefined;

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.yuyelight.launcher',
  productName: 'Yuyelight Launcher',
  directories: {
    output: 'dist',
  },
  files: ['electron/**/*', 'app/**/*', 'config/**/*', 'assets/**/*'],
  ...(publishConfig ? { publish: publishConfig } : {}),
  win: {
    signAndEditExecutable: false,
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
    ],
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Yuyelight Launcher',
    artifactName: 'Yuyelight-Launcher-Setup-${version}-x64.${ext}',
  },
  portable: {
    artifactName: 'Yuyelight-Launcher-Portable-${version}-x64.${ext}',
  },
};
